import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, ChevronLeft, ChevronRight, Clock, Download, ExternalLink, FolderOpen, HardDrive, Loader2, PackageCheck, Tag } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { FolderPicker, friendlyPath } from '@/components/torrents/FolderPicker'
import { catalogApi, settingsApi, torrentApi } from '@/services/api'
import type { CatalogGame, Settings, SpaceCheck } from '@/types'
import { bytes } from '@/lib/format'

/** "fg-optional-russian-voiceover" -> "Russian voiceover" */
function partLabel(part: string): string {
  const s = part.replace(/^(fg-optional|fg-selective|setup-fitgirl-selective)-?/i, '').replace(/[-_]+/g, ' ').trim()
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : part
}

const STEPS = ['Game', 'Components', 'Folders', 'Review']

interface Props {
  game: CatalogGame | null
  open: boolean
  onClose: () => void
}

export function GameDownloadDialog({ game, open, onClose }: Props) {
  const navigate = useNavigate()
  const [detail, setDetail] = useState<CatalogGame | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [downloadPath, setDownloadPath] = useState<string | null>(null)
  const [installPath, setInstallPath] = useState<string | null>(null)
  const [picker, setPicker] = useState<'download' | 'install' | null>(null)
  const [autoInstall, setAutoInstall] = useState(true)
  // Optional parts start unchecked: skipping them is the point, and each one selected
  // costs download time and disk as well as install time.
  const [wanted, setWanted] = useState<Set<string>>(new Set())
  // From the torrent's own file list (null until read): many repack pages never name the
  // parts, and the torrent gives sizes too. The page's list shows meanwhile.
  const [torrentParts, setTorrentParts] = useState<{ part: string; bytes: number }[] | null>(null)
  const [partsState, setPartsState] = useState<'loading' | 'done' | 'failed'>('loading')
  const [space, setSpace] = useState<SpaceCheck | null>(null)
  const [adding, setAdding] = useState(false)
  const [step, setStep] = useState(0)
  // A dead cover host leaves a zero-height <img> and the title overlay floats loose.
  const [imgBroken, setImgBroken] = useState(false)

  useEffect(() => {
    if (!open || !game) {
      setDetail(null); setPicker(null); setImgBroken(false); setWanted(new Set())
      setDownloadPath(null); setInstallPath(null); setAutoInstall(true); setStep(0)
      return
    }
    let stale = false
    catalogApi.game(game.url)
      .then(d => { if (!stale) setDetail(d) })
      .catch(e => { if (!stale) { toast.error((e as Error).message); onClose() } })
    settingsApi.get().then(s => { if (!stale) setSettings(s) }).catch(() => undefined)
    return () => { stale = true }
  }, [open, game, onClose])

  useEffect(() => {
    setTorrentParts(null); setPartsState('loading')
    if (!open || !game) return
    let stale = false
    let timer: ReturnType<typeof setTimeout>
    const started = Date.now()
    const poll = () => {
      catalogApi.parts(game.url).then(r => {
        if (stale) return
        if (r.ready) {
          const parts = r.parts ?? []
          setPartsState(r.error ? 'failed' : 'done')
          if (r.error) return
          setTorrentParts(parts)
          // Selective voice packs: the game needs one language, so English starts ticked.
          setWanted(new Set(parts.map(p => p.part).filter(p => /selective/i.test(p) && /english/i.test(p))))
        } else if (Date.now() - started < 90_000) {
          timer = setTimeout(poll, 2000)
        } else setPartsState('failed')
      }).catch(() => { if (!stale) setPartsState('failed') })
    }
    poll()
    return () => { stale = true; clearTimeout(timer) }
  }, [open, game])

  const parts = torrentParts ?? (detail?.optionalParts ?? []).map(part => ({ part, bytes: 0 }))

  const effectiveInstall = installPath ?? settings?.installPath ?? null
  const needsInstallFolder = autoInstall && !effectiveInstall
  const effectiveDownload = downloadPath ?? settings?.downloadPath ?? null
  const skipParts = parts.map(p => p.part).filter(p => !wanted.has(p))
  const skipKey = skipParts.join(',')

  // Asked again whenever the answer can change, including when the torrent's real size arrives.
  useEffect(() => {
    setSpace(null)
    if (!open || !game || !settings) return
    let stale = false
    catalogApi.space(game.url, {
      downloadPath: effectiveDownload,
      installPath: autoInstall ? effectiveInstall : null,
      skipParts: skipKey ? skipKey.split(',') : [],
    }).then(s => { if (!stale) setSpace(s) }).catch(() => undefined) // the server checks again on add
    return () => { stale = true }
  }, [open, game, settings, effectiveDownload, effectiveInstall, autoInstall, skipKey, partsState])

  const blocked = space?.downloadFits === false

  const toggle = (part: string) =>
    setWanted(prev => {
      const next = new Set(prev)
      if (next.has(part)) next.delete(part)
      else next.add(part)
      return next
    })

  const download = async () => {
    if (!detail?.magnet) return
    setAdding(true)
    try {
      await torrentApi.add(detail.magnet, {
        downloadPath: downloadPath ?? undefined,
        installPath: effectiveInstall ?? undefined,
        autoInstall,
        skipParts,
      })
      // Remember folders picked here as the defaults, so the next download starts with them.
      if (settings && ((installPath && installPath !== settings.installPath) || (downloadPath && downloadPath !== settings.downloadPath))) {
        settingsApi.update({ ...settings, installPath: installPath ?? settings.installPath, downloadPath: downloadPath ?? settings.downloadPath })
          .catch(() => undefined) // a failed save must not undo the download that just started
      }
      toast.success(autoInstall
        ? `Downloading ${detail.title} - it installs itself when done`
        : `Download started: ${detail.title}`)
      onClose()
      navigate('/torrents')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setAdding(false)
    }
  }

  const wantedParts = parts.filter(p => wanted.has(p.part))
  const skippedBytes = parts.filter(p => !wanted.has(p.part)).reduce((s, p) => s + p.bytes, 0)
  const downloadBytes = parts.reduce((s, p) => s + p.bytes, 0)

  const hasHltb = detail &&(detail.hltbMain || detail.hltbRushed || detail.hltbCompletionist)

  return (
    <Dialog open={open} onOpenChange={v => !v && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[92vh] overflow-y-auto overflow-x-hidden p-0 gap-0">
        {!detail ? (
          <div className="flex items-center justify-center py-20">
            <DialogTitle className="sr-only">Loading game</DialogTitle>
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            <div className="relative w-full min-w-0 bg-muted overflow-hidden rounded-t-xl">
              {detail.imageUrl && !imgBroken ? (
                <img
                  src={detail.imageUrl}
                  alt=""
                  className="w-full object-cover max-h-60"
                  onError={() => setImgBroken(true)}
                />
              ) : (
                <div className="w-full h-36 flex items-center justify-center">
                  <span className="text-5xl font-bold text-muted-foreground/30 select-none">
                    {detail.title.charAt(0).toUpperCase()}
                  </span>
                </div>
              )}
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent pt-10 pb-3 px-4">
                <DialogTitle className="text-white font-semibold text-base leading-snug line-clamp-2 pr-6">
                  {detail.title}
                </DialogTitle>
                {detail.postedAt && (
                  <p className="text-[11px] text-white/70 mt-0.5">Repacked {detail.postedAt}</p>
                )}
              </div>
            </div>

            <div className="min-w-0 p-4 space-y-3">
              <ol className="flex items-center gap-1.5" aria-label="Steps">
                {STEPS.map((label, i) => (
                  <li key={label} className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className={`h-1 rounded-full ${i <= step ? 'bg-primary' : 'bg-muted'}`} />
                    <span className={`truncate text-[10px] ${i === step ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}
                          aria-current={i === step ? 'step' : undefined}>
                      {i + 1}. {label}
                    </span>
                  </li>
                ))}
              </ol>

              {step === 0 && (<>
              {detail.genres && (
                <div className="flex flex-wrap gap-1">
                  {detail.genres.split(',').map(g => g.trim()).filter(Boolean).slice(0, 6).map(g => (
                    <span key={g} className="rounded-full border px-2 py-0.5 text-[10px] text-muted-foreground">{g}</span>
                  ))}
                </div>
              )}

              {detail.summary && (
                <p className="text-xs text-muted-foreground leading-relaxed line-clamp-4">{detail.summary}</p>
              )}

              <div className="flex flex-wrap gap-2">
                {detail.repackSize && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs font-medium">
                    <Tag className="size-3 text-primary" /> Repack {detail.repackSize}
                  </span>
                )}
                {detail.originalSize && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs font-medium">
                    <HardDrive className="size-3 text-primary" /> Original {detail.originalSize}
                  </span>
                )}
                {detail.steamPrice && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-foreground">
                    Steam: {detail.steamPrice}
                  </span>
                )}
              </div>

              {hasHltb && (
                <div className="rounded-lg border bg-muted/40 px-3 py-2.5">
                  <p className="text-[11px] font-medium text-muted-foreground flex items-center gap-1 mb-2">
                    <Clock className="size-3" /> How Long to Beat
                  </p>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    {detail.hltbMain != null && <HltbCell label="Main Story" hours={detail.hltbMain} />}
                    {detail.hltbRushed != null && <HltbCell label="Rushed" hours={detail.hltbRushed} />}
                    {detail.hltbCompletionist != null && <HltbCell label="100%" hours={detail.hltbCompletionist} />}
                  </div>
                </div>
              )}

              {detail.screenshots.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {detail.screenshots.map(src => (
                    <img
                      key={src}
                      src={src}
                      alt=""
                      loading="lazy"
                      className="h-20 shrink-0 rounded-md object-cover"
                      onError={e => { e.currentTarget.style.display = 'none' }}
                    />
                  ))}
                </div>
              )}

              {(detail.developers || detail.publishers) && (
                <div className="text-[11px] text-muted-foreground space-y-0.5">
                  {detail.developers && (
                    <p><span className="font-semibold text-foreground/70">Dev</span> · {detail.developers}</p>
                  )}
                  {detail.publishers && (
                    <p><span className="font-semibold text-foreground/70">Pub</span> · {detail.publishers}</p>
                  )}
                </div>
              )}

              <a
                href={detail.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
              >
                View on FitGirl Repacks <ExternalLink className="size-3" />
              </a>
              </>)}

              {step === 1 && parts.length === 0 && partsState !== 'loading' && (
                <p className="rounded-lg border bg-muted/40 px-3 py-4 text-center text-xs text-muted-foreground">
                  This repack has no optional parts - everything in it is needed.
                </p>
              )}

              {step === 1 && (parts.length > 0 || partsState === 'loading') && (
                <div className="space-y-2">
                  <p className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                    Optional components
                    {partsState === 'loading' && (
                      <><Loader2 className="size-3 animate-spin" /> reading the torrent's file list...</>
                    )}
                  </p>
                  <div className="space-y-1">
                    {parts.map(({ part, bytes: size }) => (
                      <label
                        key={part}
                        className="flex cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 transition-colors hover:bg-muted/50"
                      >
                        <input
                          type="checkbox"
                          checked={wanted.has(part)}
                          onChange={() => toggle(part)}
                          className="size-3.5 shrink-0 accent-primary"
                        />
                        <span className="min-w-0 flex-1 truncate text-xs">{partLabel(part)}</span>
                        {size > 0 && <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{bytes(size)}</span>}
                      </label>
                    ))}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Unchecked parts are never downloaded, and the installer skips what is not there.
                  </p>
                </div>
              )}

              {step === 2 && (<>
              <PathRow
                label="Download to"
                value={friendlyPath(downloadPath ?? settings?.downloadPath ?? null)}
                open={picker === 'download'}
                onToggle={() => setPicker(p => (p === 'download' ? null : 'download'))}
                bordered={false}
              >
                <FolderPicker value={downloadPath} onChange={setDownloadPath} />
              </PathRow>

              <div className="border-t pt-2.5 space-y-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={autoInstall}
                    onChange={e => setAutoInstall(e.target.checked)}
                    className="size-3.5 accent-primary"
                  />
                  <PackageCheck className="size-3.5 text-primary" />
                  Install automatically when the download finishes
                </label>
                {autoInstall && (
                  <PathRow
                    label="Install to"
                    value={friendlyPath(effectiveInstall, 'Not set - choose a folder')}
                    open={picker === 'install'}
                    onToggle={() => setPicker(p => (p === 'install' ? null : 'install'))}
                    bordered={false}
                  >
                    <FolderPicker value={installPath ?? settings?.installPath ?? null} onChange={setInstallPath} />
                  </PathRow>
                )}
              </div>
              </>)}

              {step === 3 && (
                <dl className="divide-y rounded-lg border text-xs">
                  <ReviewRow label="Components" onEdit={() => setStep(1)}>
                    {wantedParts.length === 0
                      ? (parts.length ? 'None - only the required files' : 'No optional parts')
                      : wantedParts.map(p => partLabel(p.part)).join(', ')}
                  </ReviewRow>
                  <ReviewRow label="Download to" onEdit={() => setStep(2)}>
                    {friendlyPath(downloadPath ?? settings?.downloadPath ?? null)}
                  </ReviewRow>
                  <ReviewRow label="Install" onEdit={() => setStep(2)}>
                    {autoInstall ? `Automatically, to ${friendlyPath(effectiveInstall, 'no folder chosen')}` : 'No - download only'}
                  </ReviewRow>
                  {downloadBytes > 0 && (
                    <ReviewRow label="Download size">
                      {detail.repackSize ? `${detail.repackSize} base` : 'Base files'}
                      {skippedBytes > 0 && ` · skipping ${bytes(skippedBytes)}`}
                    </ReviewRow>
                  )}
                </dl>
              )}

              {space && blocked && (
                <SpaceNote tone="bad" title="Not enough space to download">
                  Needs {bytes(space.downloadNeeds)} in {friendlyPath(effectiveDownload)}, {bytes(space.downloadFree)} free.
                  Free up {bytes((space.downloadNeeds ?? 0) - (space.downloadFree ?? 0))} or pick another folder.
                </SpaceNote>
              )}
              {space && !space.installFits && (
                <SpaceNote tone="warn" title="Will not install with the space you have">
                  Needs about {bytes(space.installNeeds)} for {friendlyPath(effectiveInstall)}, {bytes(space.installFree)} free.
                  {!blocked && ' You can still download it now and free up space before installing.'}
                </SpaceNote>
              )}

              <div className="flex gap-2 border-t pt-3">
                {step > 0 && (
                  <Button variant="outline" onClick={() => setStep(s => s - 1)} className="gap-1">
                    <ChevronLeft className="size-4" /> Back
                  </Button>
                )}
                {step < STEPS.length - 1 ? (
                  <Button
                    onClick={() => { setPicker(null); setStep(s => s + 1) }}
                    disabled={!detail.magnet || (step === 2 && needsInstallFolder)}
                    className="flex-1 gap-1"
                  >
                    {!detail.magnet ? 'No magnet link for this repack'
                      : step === 2 && needsInstallFolder ? 'Choose an install folder first'
                      : <>Next <ChevronRight className="size-4" /></>}
                  </Button>
                ) : (
                  <Button onClick={download} disabled={adding || !detail.magnet || needsInstallFolder || blocked} className="flex-1 gap-2">
                    {adding
                      ? <><Loader2 className="size-4 animate-spin" /> Starting...</>
                      : blocked ? 'Not enough space'
                      : <><Download className="size-4" /> {autoInstall ? 'Download & install' : 'Download'}</>}
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function PathRow({ label, value, open, onToggle, bordered = true, children }: {
  label: string
  value: string
  open: boolean
  onToggle: () => void
  bordered?: boolean
  children: React.ReactNode
}) {
  return (
    <div className={`space-y-2 ${bordered ? 'border-t pt-2.5' : ''}`}>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <FolderOpen className="size-3.5 shrink-0" />
        <span className="flex-1 truncate text-left">
          {label} <span className="font-medium text-foreground">{value}</span>
        </span>
        <span className="shrink-0">{open ? 'Hide' : 'Change'}</span>
      </button>
      {open && children}
    </div>
  )
}

function SpaceNote({ tone, title, children }: { tone: 'bad' | 'warn'; title: string; children: React.ReactNode }) {
  return (
    <div
      role={tone === 'bad' ? 'alert' : 'status'}
      className={`flex gap-2 rounded-lg border px-3 py-2 text-xs ${tone === 'bad' ? 'border-bad/30 bg-bad/10 text-bad' : 'border-warn/30 bg-warn/10 text-warn'}`}
    >
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
      <p><span className="font-semibold">{title}.</span> {children}</p>
    </div>
  )
}

function ReviewRow({ label, onEdit, children }: { label: string; onEdit?: () => void; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 px-3 py-2.5">
      <dt className="w-24 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 break-words">{children}</dd>
      {onEdit && (
        <button type="button" onClick={onEdit} className="shrink-0 text-muted-foreground hover:text-foreground">
          Edit
        </button>
      )}
    </div>
  )
}

function HltbCell({ label, hours }: { label: string; hours: number }) {
  return (
    <div className="space-y-0.5">
      <p className="text-[10px] text-muted-foreground">{label}</p>
      <p className="text-sm font-bold tabular-nums">{hours}h</p>
    </div>
  )
}
