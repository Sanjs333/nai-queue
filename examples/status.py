"""Read an existing member's counters. Python 3.10+, standard library only."""
import hashlib
import http.client
import json
import os
import re
import uuid
from urllib.parse import urlsplit


def digest(value):
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


def status(service, api_key, device_id):
    # Require the canonical HTTPS origin printed by invitationService() in JS.
    if not re.fullmatch(r'https://[a-z0-9.-]+(?::[0-9]+)?/', service):
        raise ValueError('Expected a canonical lowercase HTTPS service URL ending in /')
    url = urlsplit(service)
    if not url.hostname or url.port == 443 or not api_key.strip():
        raise ValueError('Check the service URL and shared key')
    if str(uuid.UUID(device_id)) != device_id or uuid.UUID(device_id).version != 4:
        raise ValueError('Expected the enrolled UUID v4')
    key_hash = digest(api_key.strip())
    member_id = digest(json.dumps([service, key_hash, device_id], separators=(',', ':')))
    payload = json.dumps(dict(action='status', key_hash=key_hash, member_id=member_id))
    connection = http.client.HTTPSConnection(url.hostname, url.port, timeout=10)
    try:
        connection.request('POST', '/', payload, {'Content-Type': 'application/json'})
        response = connection.getresponse()
        if response.status != 200:
            raise RuntimeError(f'Member status request failed (HTTP {response.status})')
        data = response.read(4097)
        if len(data) > 4096:
            raise ValueError('Unexpected response size')
        return json.loads(data)
    finally:
        connection.close()


if __name__ == '__main__':
    member = status(os.environ['QUEUE_URL'], os.environ['NAI_API_KEY'], os.environ['QUEUE_DEVICE_ID'])
    print(json.dumps({'number': member['number'], 'day': member['usage']['day']}))
