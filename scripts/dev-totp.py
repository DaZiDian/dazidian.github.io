#!/usr/bin/env python3
"""Print the current TOTP code for a base32 secret (dev helper).

Usage: python scripts/dev-totp.py <BASE32SECRET> [offset]
"""
import base64
import hashlib
import hmac
import struct
import sys
import time

secret = sys.argv[1].strip().upper()
offset = int(sys.argv[2]) if len(sys.argv) > 2 else 0
key = base64.b32decode(secret + "=" * ((8 - len(secret) % 8) % 8))
counter = int(time.time()) // 30 + offset
digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
o = digest[-1] & 0x0F
num = ((digest[o] & 0x7F) << 24) | (digest[o + 1] << 16) | (digest[o + 2] << 8) | digest[o + 3]
print(str(num % 1_000_000).zfill(6))
