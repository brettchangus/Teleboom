"""Local LG webOS remote for a-Shell mini. Keep in the shared Shortcuts folder."""
import base64
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import ssl
import sys
import tempfile

# Keep the remote key out of the shared Shortcuts directory.
PAIRING = Path.home() / "Library" / "Application Support" / "Teleboom" / "lg-tv.json"
TV_APPS = {
    "hbo": "com.wbd.stream",
    "prime": "amazon",
    "disney": "com.disney.disneyplus-prod",
    "apple-tv": "com.apple.appletv",
}
UUID = r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"
TARGETS = {
    "hbo": UUID,
    "disney": UUID,
    "prime": r"(?:[A-Z0-9]{10,32}|amzn1\.dv\.gti\." + UUID + ")",
    "apple-tv": r"umc\.cmc\.[a-zA-Z0-9]{15,36}",
}


def launch_payload(service, title):
    if service == "netflix" and title and re.fullmatch("[0-9]{5,12}", title):
        content = "m=http%3A%2F%2Fapi.netflix.com%2Fcatalog%2Ftitles%2Fmovies%2F" + title + "&source_type=4"
        return {"id": "netflix", "contentId": content, "params": {"contentId": content}}
    if service not in TV_APPS:
        raise ValueError("Unknown app or invalid Netflix title.")
    app = TV_APPS[service]
    if title is None:
        return {"id": app}
    if not re.fullmatch(TARGETS[service], title):
        raise ValueError("Invalid streaming title ID.")
    content = "page=play&id=" + title if service == "disney" else title
    if service == "hbo":
        # Build the LG Search link here. Only a validated UUID crosses the shell.
        content = "bolt-video-" + title + "?utm_source=universal_search"
    params = {"contentTarget": content}
    if service in ("hbo", "disney"):
        params["handledBy"] = "app"
    return {"id": app, "contentId": content, "params": params}


def local_ip(address):
    ip = ipaddress.IPv4Address(address)
    if not any(ip in ipaddress.IPv4Network(net) for net in
               ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
        raise ValueError("Enter the TV's private IPv4 address.")
    return str(ip)


def save_pairing(address, fingerprint, key):
    PAIRING.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    data = {"address": address, "fingerprint": fingerprint, "clientKey": key}
    with tempfile.NamedTemporaryFile("w", dir=PAIRING.parent, delete=False) as tmp:
        try:
            json.dump(data, tmp)
            tmp.close()
            os.replace(tmp.name, PAIRING)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def load_pairing():
    if not PAIRING.is_file():
        raise ValueError("Pair this iPhone with the TV first.")
    data = json.loads(PAIRING.read_text())
    if not isinstance(data, dict) or not all(isinstance(data.get(k), str) and data[k]
            for k in ("address", "fingerprint", "clientKey")):
        raise ValueError("Pairing file is invalid. Forget this TV and pair again.")
    return local_ip(data["address"]), data["fingerprint"], data["clientKey"]


def read_exact(sock, count):
    data = bytearray()
    while len(data) < count:
        chunk = sock.recv(count - len(data))
        if not chunk:
            raise ConnectionError("TV closed the connection")
        data.extend(chunk)
    return bytes(data)


def upgrade(sock, address):
    nonce = base64.b64encode(os.urandom(16))
    headers = (
        b"GET / HTTP/1.1\r\nHost: " + address.encode() + b":3001\r\n"
        b"Upgrade: websocket\r\nConnection: Upgrade\r\n"
        b"Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: " + nonce + b"\r\n\r\n"
    )
    sock.sendall(headers)
    response = bytearray()
    while not response.endswith(b"\r\n\r\n"):
        if len(response) >= 8192:
            raise ValueError("WebSocket headers too long")
        response.extend(read_exact(sock, 1))
    lines = bytes(response).split(b"\r\n")
    if lines[0].split()[1:2] != [b"101"]:
        raise ValueError("TV did not accept the WebSocket upgrade")
    expected = base64.b64encode(hashlib.sha1(
        nonce + b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
    ).digest())
    if not any(line.partition(b":")[0].lower() == b"sec-websocket-accept"
               and line.partition(b":")[2].strip() == expected for line in lines):
        raise ValueError("Invalid WebSocket response")


def send_frame(sock, opcode, payload):
    size = len(payload)
    if size > 65535 or (opcode >= 8 and size > 125):
        raise ValueError("Unexpected frame length.")
    length = bytes([128 | size]) if size < 126 else b"\xfe" + size.to_bytes(2, "big")
    mask = os.urandom(4)
    masked = bytes(v ^ mask[i % 4] for i, v in enumerate(payload))
    sock.sendall(bytes([128 | opcode]) + length + mask + masked)


def exchange(sock, message, expected):
    send_frame(sock, 1, json.dumps(message).encode())
    for _ in range(16):
        first, size = read_exact(sock, 2)
        if size == 126:
            size = int.from_bytes(read_exact(sock, 2), "big")
        elif size >= 127:
            raise ValueError("Unexpected frame length.")
        data = read_exact(sock, size)
        if first == 0x89:
            send_frame(sock, 10, data)
            continue
        if first != 0x81:
            raise ValueError("TV closed the connection or sent an unexpected response.")
        reply = json.loads(data)
        payload = reply.get("payload", {})
        if reply.get("type") == "error" or payload.get("returnValue") is False:
            raise ValueError("The TV declined the " + message["id"] + " request.")
        # Some TVs omit the request ID from the final registration event.
        if reply.get("type") == expected and (expected == "registered" or reply.get("id") == message["id"]):
            return payload
    raise ValueError("TV did not confirm the request.")


def control(sock, address, fingerprint, key, payload):
    actual = hashlib.sha256(sock.getpeercert(binary_form=True)).hexdigest()
    if fingerprint is not None and actual != fingerprint:
        raise ValueError("TV certificate changed. Check the TV address before pairing again.")
    upgrade(sock, address)
    registration = {
        "forcePairing": False, "pairingType": "PROMPT",
        "manifest": {"manifestVersion": 1, "appVersion": "1.0", "permissions": ["LAUNCH"]},
    }
    if key:
        registration["client-key"] = key
    else:
        print("Accept the pairing prompt on your LG TV.", flush=True)
        sock.settimeout(60)
    registered = exchange(sock, {
        "type": "register", "id": "register", "payload": registration,
    }, "registered")
    if not key:
        new_key = registered.get("client-key")
        if not isinstance(new_key, str) or not new_key:
            raise ValueError("TV did not provide a pairing key.")
        save_pairing(address, actual, new_key)
        print("Paired. The TV key is saved in a-Shell mini.")
        return

    result = exchange(sock, {
        "type": "request", "id": "launch", "uri": "ssap://system.launcher/launch",
        "payload": payload,
    }, "response")
    if result.get("returnValue") is not True:
        raise ValueError("TV did not confirm the launch request.")
    print("TV accepted the launch request.")


def main(args):
    if args == ["forget"]:
        PAIRING.unlink(missing_ok=True)
        print("Removed the TV key from this iPhone.")
        return
    if len(args) in (2, 3) and args[0] == "pair":
        if PAIRING.exists():
            raise ValueError("Already paired. Run forget before replacing the pairing.")
        address = local_ip(args[1])
        fingerprint = args[2].lower() if len(args) == 3 else None
        key = payload = None
    elif len(args) in (1, 2) and (args[0] in TV_APPS or args[0] == "netflix"):
        payload = launch_payload(args[0], args[1] if len(args) == 2 else None)
        address, fingerprint, key = load_pairing()
    else:
        raise ValueError("Use pair TV_IP, APP [TITLE_ID], or forget.")

    # webOS uses its own issuer. Pin the first approved certificate on this phone.
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    with socket.create_connection((address, 3001), timeout=10) as raw:
        with context.wrap_socket(raw) as sock:
            control(sock, address, fingerprint, key, payload)
            try:
                send_frame(sock, 8, b"\x03\xe8")
            except OSError:
                pass


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (ValueError, OSError, AttributeError, TypeError) as error:
        print("Teleboom:", error if type(error) in (ValueError, TimeoutError) else
              "Check the saved pairing, local network access and TV power.")
        sys.exit(1)
