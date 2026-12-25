"""Run from the repo root with python -B -m unittest discover -s extensions/ashell/tests."""
import base64
import contextlib
import hashlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from extensions.ashell.src import teleboom as remote


class FakeTV:
    def __init__(self, accept=True):
        self.incoming = bytearray()
        self.messages = []
        self.accept = accept

    def getpeercert(self, binary_form):
        return b"sample TV certificate"

    def settimeout(self, seconds):
        pass

    def recv(self, count):
        chunk = self.incoming[:count]
        del self.incoming[:count]
        return chunk

    def reply(self, data):
        body = json.dumps(data).encode()
        assert len(body) < 126
        self.incoming.extend(bytes([129, len(body)]) + body)

    def sendall(self, data):
        if data.startswith(b"GET "):
            nonce = data.split(b"Sec-WebSocket-Key: ")[1].split(b"\r\n")[0]
            digest = hashlib.sha1(nonce + b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
            self.incoming.extend(b"HTTP/1.1 101 OK\r\nSec-WebSocket-Accept: " +
                                 base64.b64encode(digest.digest()) + b"\r\n\r\n")
            return
        if data[0] == 136:
            return
        assert data[0] == 129 and data[1] & 128
        start = 4 if data[1] == 254 else 2
        mask = data[start:start + 4]
        body = bytes(v ^ mask[i % 4] for i, v in enumerate(data[start + 4:]))
        assert len(body) == (int.from_bytes(data[2:4], "big") if start == 4 else data[1] & 127)
        msg = json.loads(body)
        self.messages.append(msg)
        if not self.accept:
            self.reply({"type": "error"})
        elif msg["type"] == "register":
            self.reply({"type": "response", "id": "register", "payload": {"pairingType": "PROMPT"}})
            self.reply({"type": "registered", "payload": {"client-key": "sample-key"}})
        else:
            self.reply({"type": "response", "id": "launch", "payload": {"returnValue": True}})


class PhoneTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.file = Path(folder.name) / "Teleboom" / "lg-tv.json"
        setting = patch.object(remote, "PAIRING", self.file)
        setting.start()
        self.addCleanup(setting.stop)
        self.ip = "192.168.1.10"

    def test_pair_then_launch_then_forget(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            phone = FakeTV()
            remote.control(phone, self.ip, None, None, None)
            self.assertEqual(len(phone.messages), 1)
            self.assertNotIn("client-key", phone.messages[0]["payload"])
            self.assertEqual(set(json.loads(self.file.read_text())),
                             {"address", "fingerprint", "clientKey"})
            second = FakeTV()
            remote.control(second, *remote.load_pairing(), remote.launch_payload("netflix", "80057281"))
            self.assertEqual(second.messages[0]["payload"]["client-key"], "sample-key")
            launch = second.messages[1]["payload"]
            self.assertEqual(launch["id"], "netflix")
            self.assertEqual(launch["params"]["contentId"], launch["contentId"])
            self.assertIn("movies%2F80057281&source_type=4", launch["contentId"])
            remote.main(["forget"])
            self.assertFalse(self.file.exists())
        self.assertNotIn("sample-key", output.getvalue())

    def test_changed_certificate_stops_before_upgrade(self):
        phone = FakeTV()
        with self.assertRaisesRegex(ValueError, "certificate changed"):
            remote.control(phone, self.ip, "wrong", "sample-key", remote.launch_payload("hbo", None))
        self.assertEqual(phone.messages, [])
        self.assertEqual(phone.incoming, b"")

    def test_no_key_on_decline(self):
        with self.assertRaisesRegex(ValueError, "declined"):
            remote.control(FakeTV(False), self.ip, None, None, None)
        self.assertFalse(self.file.exists())

    @patch("socket.create_connection")
    def test_four_services_reuse_saved_key_for_title_and_app(self, connect):
        uid = "d2ab699b-67da-4906-a7a4-5bc542c953cf"
        fingerprint = hashlib.sha256(FakeTV().getpeercert(True)).hexdigest()
        remote.save_pairing(self.ip, fingerprint, "existing-key")
        original = self.file.read_bytes()
        for service, app, title in [
            ("disney", "com.disney.disneyplus-prod", uid),
            ("hbo", "com.wbd.stream", uid),
            ("prime", "amazon", "B0CN4HV16N"),
            ("prime", "amazon", "amzn1.dv.gti." + uid),
            ("apple-tv", "com.apple.appletv", "umc.cmc.3t6dvnnr87zwd4wmvpdx5came"),
        ]:
            for args in ([service], [service, title]):
                tv = FakeTV()
                with self.subTest(args=args), patch.object(remote.ssl, "SSLContext") as ctx:
                    ctx.return_value.wrap_socket.return_value.__enter__.return_value = tv
                    with contextlib.redirect_stdout(io.StringIO()):
                        remote.main(args)
                    self.assertEqual(tv.messages[0]["payload"]["client-key"], "existing-key")
                    expected = {"id": app}
                    if len(args) == 2:
                        target = "page=play&id=" + title if service == "disney" else title
                        if service == "hbo":
                            target = "bolt-video-" + title + "?utm_source=universal_search"
                        params = {"contentTarget": target}
                        if service in ("disney", "hbo"):
                            params["handledBy"] = "app"
                        expected.update(contentId=target, params=params)
                    self.assertEqual(tv.messages[1]["payload"], expected)
                    self.assertEqual(self.file.read_bytes(), original)

    @patch("socket.create_connection")
    def test_invalid_or_unpaired_requests_stay_offline(self, connect):
        remote.save_pairing(self.ip, "test", "sample-key")
        for args in (["hbo", "bad"], ["disney", "page=play&id=test"], ["prime", "X;other"],
                     ["apple-tv", "https://example.com"], ["unknown"], ["netflix"]):
            with self.assertRaises(ValueError):
                remote.main(args)
        self.file.unlink()
        for args in (["netflix", "80057281"], ["netflix", "12345;other"], ["pair", "8.8.8.8"],
                     ["pair", "localhost"], ["netflix"], ["netflix", "１２３４５"]):
            with self.assertRaises(ValueError):
                remote.main(args)
        connect.assert_not_called()
