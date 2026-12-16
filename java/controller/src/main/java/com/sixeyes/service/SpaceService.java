package com.sixeyes.service;

import com.sixeyes.model.CatalogGame;
import com.sixeyes.repo.CatalogGameRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.io.File;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Does a game fit? The one place that answers it, for the dialog, for adding and for installing.
 * An unknown size or folder never blocks: the agent checks again once it has the file list.
 *
 * <p>ponytail: compares with the space free right now; other unfinished downloads are not
 * reserved. Subtract their remaining bytes here if two big ones are often queued together.
 */
@Service
@RequiredArgsConstructor
public class SpaceService {

    private final PythonClientService python;
    private final CatalogGameRepository catalog;

    /** Bytes; null where unknown. installNeeds includes the download when both share a drive. */
    public record SpaceCheck(Long downloadNeeds, Long downloadFree, boolean downloadFits,
                             Long installNeeds, Long installFree, boolean installFits) {}

    private static final Pattern SIZE = Pattern.compile("(\\d+(?:[.,]\\d+)?)\\s*(MB|GB|TB)", Pattern.CASE_INSENSITIVE);
    /** Drive-letter paths only: asking Windows about a UNC share would contact its host. */
    private static final Pattern LOCAL = Pattern.compile("^[A-Za-z]:[\\\\/].*");

    /** installPath null means the game will not be installed. */
    public SpaceCheck check(String magnet, String downloadPath, String installPath, List<String> skipParts) {
        Long download = downloadBytes(magnet, skipParts);
        Long downloadFree = isLocal(downloadPath) ? free(downloadPath) : agentFree();
        Long install = installPath == null ? null : fromCatalog(magnet, CatalogGame::getOriginalSize);
        Long installFree = installPath == null ? null : free(installPath);
        if (install != null && download != null && sameDrive(downloadPath, installPath)) {
            install += download; // the repack stays on disk while its setup unpacks beside it
        }
        return new SpaceCheck(download, downloadFree, fits(download, downloadFree),
                install, installFree, fits(install, installFree));
    }

    /** Why this download cannot start, or null when it fits (or nobody knows). */
    public String downloadShortage(String magnet, String downloadPath, List<String> skipParts) {
        SpaceCheck c = check(magnet, downloadPath, null, skipParts);
        return c.downloadFits() ? null
                : message(" to download", downloadPath, c.downloadNeeds(), c.downloadFree());
    }

    /** Why a finished download would probably not install, or null. */
    public String installShortage(String magnet, String installPath) {
        if (installPath == null) return null;
        Long needs = fromCatalog(magnet, CatalogGame::getOriginalSize);
        Long free = free(installPath);
        return fits(needs, free) ? null : message(" to install", installPath, needs, free);
    }

    private static String message(String action, String path, long needs, long free) {
        String drive = isLocal(path) ? path.substring(0, 2).toUpperCase(Locale.ROOT) : "the download drive";
        return "Not enough space" + action + ": needs " + gb(needs) + " on " + drive + ", "
                + gb(free) + " free";
    }

    private static String gb(long bytes) {
        return String.format(Locale.US, "%.1f GB", bytes / (double) (1L << 30));
    }

    static boolean fits(Long needs, Long free) {
        return needs == null || free == null || needs <= free;
    }

    /** Exact, minus skipped parts, once the agent has read the torrent; else the page's smallest size. */
    private Long downloadBytes(String magnet, List<String> skipParts) {
        try {
            // start=false: a probe started now would collide with the download about to begin.
            Object reply = python.postJson("/python/magnet/parts", Map.of("magnet", magnet, "start", false));
            if (reply instanceof Map<?, ?> m && m.get("totalBytes") instanceof Number total) {
                long bytes = total.longValue();
                if (skipParts != null && m.get("parts") instanceof List<?> parts) {
                    for (Object p : parts) {
                        if (p instanceof Map<?, ?> part && part.get("bytes") instanceof Number n
                                && skipParts.contains(String.valueOf(part.get("part")))) {
                            bytes -= n.longValue();
                        }
                    }
                }
                return bytes;
            }
        } catch (RuntimeException agentDown) {
            // The catalog's number below is good enough.
        }
        return fromCatalog(magnet, CatalogGame::getRepackSize);
    }

    private Long fromCatalog(String magnet, Function<CatalogGame, String> size) {
        String hash = TorrentService.infoHash(magnet);
        if (hash == null) return null;
        return catalog.findByInfoHash(hash).stream().map(size).map(SpaceService::parseSize)
                .filter(Objects::nonNull).findFirst().orElse(null);
    }

    /** "147.4 GB", "1,05 GB", "437 MB/1.2 GB" (first one) to bytes; null when unreadable. */
    static Long parseSize(String text) {
        Matcher m = SIZE.matcher(text == null ? "" : text);
        if (!m.find()) return null;
        int shift = switch (m.group(2).toUpperCase(Locale.ROOT)) {
            case "MB" -> 20;
            case "GB" -> 30;
            default -> 40;
        };
        return (long) (Double.parseDouble(m.group(1).replace(',', '.')) * (1L << shift));
    }

    private static boolean isLocal(String path) {
        return path != null && LOCAL.matcher(path).matches();
    }

    private static boolean sameDrive(String a, String b) {
        return isLocal(a) && isLocal(b) && Character.toUpperCase(a.charAt(0)) == Character.toUpperCase(b.charAt(0));
    }

    /** Free bytes on the path's drive; null when the drive is missing or the path is not local. */
    Long free(String path) {
        if (!isLocal(path)) return null;
        File drive = new File(path.substring(0, 2) + "\\");
        return drive.exists() ? drive.getUsableSpace() : null;
    }

    /** A relative or missing folder means the agent's own default. */
    private Long agentFree() {
        try {
            Map<String, Object> info = python.fetchStorageInfo();
            return info != null && info.get("Available") instanceof Number n ? n.longValue() : null;
        } catch (RuntimeException agentDown) {
            return null;
        }
    }
}
