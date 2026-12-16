from fastapi import APIRouter, HTTPException, UploadFile, File
from pydantic import BaseModel

from app.services import torrent_service

router = APIRouter(prefix="/python", tags=["torrents"])


class AddTorrentRequest(BaseModel):
    id: int
    magnet: str
    downloadPath: str | None = None
    # FitGirl optional parts to skip by name (fg-optional-bonus-content) - priority 0,
    # never requested from peers. Matched against file names once metadata arrives.
    skipParts: list[str] = []


class TorrentIdRequest(BaseModel):
    id: int
    magnet: str | None = None
    deleteFiles: bool = False


@router.post("/add", status_code=201)
def add(body: AddTorrentRequest):
    try:
        return torrent_service.add_torrent(
            body.id, body.magnet, body.downloadPath, body.skipParts)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


class MagnetRequest(BaseModel):
    magnet: str
    start: bool = True


@router.post("/magnet/parts")
def magnet_parts(body: MagnetRequest):
    try:
        return torrent_service.magnet_parts_status(body.magnet, body.start)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/get")
def get_all():
    return torrent_service.get_all()


@router.put("/pause")
def pause(body: TorrentIdRequest):
    try:
        torrent_service.pause(body.id)
        return {"success": True}
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.put("/stop")
def stop(body: TorrentIdRequest):
    torrent_service.stop(body.id)
    return {"success": True}


@router.put("/resume")
def resume(body: TorrentIdRequest):
    try:
        torrent_service.resume(body.id)
        return {"success": True}
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.delete("/remove")
def remove(body: TorrentIdRequest):
    torrent_service.remove(body.id, body.deleteFiles)
    return {"success": True, "message": "Torrent removed"}


@router.post("/parseMagnet")
async def parse_magnet(file: UploadFile = File(...)):
    raw = await file.read()
    try:
        return {"magnet": torrent_service.magnet_from_torrent_bytes(raw)}
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid .torrent file: {e}")


@router.get("/test")
def health():
    return {"status": "UP", "service": "python-engine"}
