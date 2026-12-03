import os

import pytest

lt = pytest.importorskip("libtorrent")
if not hasattr(lt, "session"):
    pytest.skip("libtorrent not functional here", allow_module_level=True)

os.environ.setdefault("AGENT_KEY", "test")
from app.services import games, geo, steam  # noqa: E402
from app.services import torrent_service as ts  # noqa: E402


def test_vdf_parses_nested_blocks_and_escapes():
    text = '''
    "AppState"
    {
        "appid"   "570"
        "name"    "Dota \\"2\\""
        // comment line
        "UserConfig" { "language" "english" }
    }'''
    app = steam.parse_vdf(text)["AppState"]
    assert app["appid"] == "570"
    assert app["name"] == 'Dota "2"'
    assert app["UserConfig"]["language"] == "english"


def test_vdf_lookup_ignores_key_case():
    tree = steam.parse_vdf('"Software" { "valve" { "Steam" { "Apps" { "10" { "Playtime" "42" } } } } }')
    apps = steam._get(steam._get(steam._get(steam._get(tree, "software"), "Valve"), "steam"), "apps")
    assert apps["10"]["Playtime"] == "42"


def test_pieces_are_bucketed_to_a_fixed_width():
    bits = [True] * 600 + [False] * 400
    buckets = ts._bucket_pieces(bits, 10)
    assert len(buckets) == 10
    assert buckets[0] == 1.0 and buckets[-1] == 0.0
    assert ts._bucket_pieces([], 10) == []
    assert ts._bucket_pieces([True, False], 256) == [1.0, 0.0]


def test_find_exe_prefers_the_game_over_installers(tmp_path):
    root = tmp_path / "Games"
    game = root / "Hades II [FitGirl Repack]"
    (game / "_Redist").mkdir(parents=True)
    (game / "unins000.exe").write_bytes(b"x" * 5000)
    (game / "_Redist" / "vc_redist.x64.exe").write_bytes(b"x" * 9000)
    (game / "CrashReporter.exe").write_bytes(b"x" * 9000)
    (game / "Hades2.exe").write_bytes(b"x" * 100)
    assert games.find_exe(str(game), [str(root)]).endswith("Hades2.exe")


def test_find_exe_falls_back_to_the_largest(tmp_path):
    root = tmp_path / "Games"
    game = root / "Some Game"
    game.mkdir(parents=True)
    (game / "small.exe").write_bytes(b"x" * 10)
    (game / "big.exe").write_bytes(b"x" * 1000)
    assert games.find_exe(str(game), [str(root)]).endswith("big.exe")


def test_exe_outside_the_game_roots_is_refused(tmp_path):
    root = tmp_path / "Games"
    root.mkdir()
    outside = tmp_path / "evil.exe"
    outside.write_bytes(b"x")
    with pytest.raises(ValueError):
        games.launch(str(outside), [str(root)])
    with pytest.raises(ValueError):
        games.find_exe(str(tmp_path), [str(root)])


def test_geo_skips_private_and_garbage_addresses():
    assert geo.country("192.168.0.10") is None
    assert geo.country("not-an-ip") is None
    assert geo.country(None) is None


def test_geo_resolves_a_public_address_when_the_database_exists(monkeypatch):
    db = os.getenv("GEOIP_TEST_DB", r"D:\SixEyes\state\dbip-country-lite.mmdb")
    if not os.path.exists(db):
        pytest.skip("no GeoIP database on this machine")
    monkeypatch.setattr(geo, "GEOIP_DB", db)
    assert geo.country("8.8.8.8") == "US"


def test_playtime_counts_only_the_signed_in_account(tmp_path, monkeypatch):
    def write(acct, appid, minutes):
        cfg = tmp_path / "userdata" / acct / "config"
        cfg.mkdir(parents=True)
        (cfg / "localconfig.vdf").write_text(
            '"UserLocalConfigStore" { "Software" { "Valve" { "Steam" { "apps" { '
            f'"{appid}" {{ "Playtime" "{minutes}" }} }} }} }} }} }}')
    write("491415489", "730", "600")
    write("1204512492", "730", "6000")  # another account on the same PC
    (tmp_path / "config").mkdir()
    (tmp_path / "config" / "loginusers.vdf").write_text(
        '"users" { "76561198451681217" { "MostRecent" "1" } }')
    monkeypatch.setattr(steam, "steam_root", lambda: str(tmp_path))
    monkeypatch.delenv("STEAM_API_KEY", raising=False)
    assert steam._playtime(str(tmp_path))["730"]["minutes"] == 600


def test_steam_install_writes_a_manifest_and_restarts_steam(tmp_path, monkeypatch):
    (tmp_path / "steamapps").mkdir()
    calls = []
    monkeypatch.setattr(steam, "steam_root", lambda: str(tmp_path))
    monkeypatch.setattr(steam, "library", lambda force=False: [])
    monkeypatch.setattr(steam, "_running_app", lambda: 0)
    monkeypatch.setattr(steam.subprocess, "run", lambda args, **kw: calls.append(args))
    monkeypatch.setattr(steam.subprocess, "Popen", lambda args, **kw: calls.append(args))
    monkeypatch.setattr(steam.psutil, "process_iter", lambda attrs: [])
    monkeypatch.setattr(steam.threading, "Thread", lambda target, args, daemon: type("T", (), {"start": lambda s: target(*args)})())
    steam.install("70", 'Half-Life: "Source"')
    acf = (tmp_path / "steamapps" / "appmanifest_70.acf").read_text()
    assert '"StateFlags"\t\t"1026"' in acf and '"installdir"\t\t"Half-Life Source"' in acf
    assert [c[1] for c in calls] == ["-shutdown", "-silent"]
    monkeypatch.setattr(steam, "_running_app", lambda: 730)
    try:
        steam.install("400", "Portal")
        assert False, "must refuse while a game runs"
    except ValueError:
        pass


def test_web_api_library_wins_when_keyed(monkeypatch):
    import io
    import json as _json
    body = {"response": {"games": [{"appid": 730, "playtime_forever": 49260, "rtime_last_played": 5}]}}
    monkeypatch.setenv("STEAM_API_KEY", "k")
    monkeypatch.setattr(steam, "account_id", lambda: "76561198451681217")
    monkeypatch.setattr(steam.urllib.request, "urlopen", lambda url, timeout: io.BytesIO(_json.dumps(body).encode()))
    steam._web.update(at=0.0, games=None)
    assert steam._playtime("unused") == {"730": {"minutes": 49260, "lastPlayed": 5}}
    steam._web.update(at=0.0, games=None)
