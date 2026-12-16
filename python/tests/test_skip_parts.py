import os

import pytest

lt = pytest.importorskip("libtorrent")
if not hasattr(lt, "session"):
    pytest.skip("libtorrent not functional here", allow_module_level=True)

os.environ.setdefault("AGENT_KEY", "test")
from app.services import torrent_service as ts  # noqa: E402


class _Files:
    def __init__(self, paths):
        self._paths = paths

    def num_files(self):
        return len(self._paths)

    def file_path(self, i):
        return self._paths[i]


def test_skip_parts_match_by_name_prefix():
    files = _Files([
        os.path.join("Game", "setup.exe"),
        os.path.join("Game", "fg-01.bin"),
        os.path.join("Game", "fg-optional-bonus-content.bin"),
        os.path.join("Game", "fg-optional-russian-part2.bin"),
    ])
    assert ts._skipped_indices(files, ["fg-optional-bonus-content", "fg-optional-russian"]) == [2, 3]
    assert ts._skipped_indices(files, []) == []


def test_skipped_parts_are_parked_out_of_the_repack_folder_once():
    files = _Files([
        os.path.join("Game", "fg-01.bin"),
        os.path.join("Game", "fg-optional-8k-backgrounds.bin"),
        os.path.join("Game", "_skipped", "fg-optional-bonus.bin"),
    ])
    assert ts._parked_paths(files, [1, 2]) == [
        (1, os.path.join("Game", "_skipped", "fg-optional-8k-backgrounds.bin")),
    ]


class _Info:
    def num_files(self):
        return 1


def test_drive_root_save_path_is_not_rejected():
    root = os.path.splitdrive(os.getcwd())[0] + os.sep
    files = _Files([os.path.join("Game", "setup.exe")])
    assert ts._validate_metadata(_Info(), files, 1, root) is None


def test_path_escape_is_rejected(tmp_path):
    files = _Files([os.path.join("..", "evil.exe")])
    assert "escapes" in ts._validate_metadata(_Info(), files, 1, str(tmp_path))


def test_optional_parts_from_the_torrent_file_list():
    files = [
        ("Game/setup.exe", 5),
        ("Game/fg-01.bin", 100),
        ("Game/fg-optional-bonus-content.bin", 10),
        ("Game/fg-optional-russian-part2.bin", 7),
        ("Game/fg-optional-russian.bin", 3),
        ("Game/fg-selective-voiceovers-english.bin", 40),
        ("Game/setup-fitgirl-selective-french.bin", 30),
    ]
    assert ts.optional_parts(files) == [
        {"part": "fg-optional-bonus-content", "bytes": 10},
        {"part": "fg-optional-russian", "bytes": 10},
        {"part": "fg-selective-voiceovers-english", "bytes": 40},
        {"part": "setup-fitgirl-selective-french", "bytes": 30},
    ]


def test_resuming_counts_only_the_bytes_still_missing(tmp_path, monkeypatch):
    (tmp_path / "game.bin").write_bytes(os.urandom(1024 * 1024))
    files = _Files(["game.bin"])
    monkeypatch.setattr(ts.shutil, "disk_usage", lambda _: type("U", (), {"free": 600 * 1024}))
    mb = 1024 * 1024
    assert ts._validate_metadata(_Info(), files, mb + 500 * 1024, str(tmp_path)) is None
    assert "Not enough disk space" in ts._validate_metadata(_Info(), files, 2 * mb, str(tmp_path))


def test_sparse_file_counts_as_empty(tmp_path):
    assert ts._allocated(str(tmp_path / "missing.bin")) == 0
