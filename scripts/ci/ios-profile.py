#!/usr/bin/env python3
"""Checks an App Store provisioning profile before a signed archive uses it.

    APPLE_TEAM_ID=... python3 -I ios-profile.py <profile.plist> <identity SHA-1> <bundle id>

<profile.plist> is the profile's content, as `security cms -D` writes it. Prints the profile's
UUID, or fails saying what is wrong without printing the profile's or the team's name.
"""
import datetime
import hashlib
import os
import plistlib
import sys


def problems(profile, identity, bundle_id, team, now):
    found = []
    app_id = profile.get('Entitlements', {}).get('application-identifier', '')
    if app_id.split('.', 1)[-1] != bundle_id:
        found.append('it is for another app ID')
    if team not in profile.get('TeamIdentifier', []):
        found.append('it belongs to a team other than APPLE_TEAM_ID')
    if 'ProvisionedDevices' in profile or profile.get('ProvisionsAllDevices'):
        found.append('it is not an App Store profile')
    expiry = profile.get('ExpirationDate')
    if expiry is None or expiry <= now:
        found.append('it has expired')
    certificates = {hashlib.sha1(c).hexdigest().upper() for c in profile.get('DeveloperCertificates', [])}
    if identity.upper() not in certificates:
        found.append('it does not include the certificate in IOS_DIST_CERT_P12_BASE64')
    return found


def main(argv):
    if len(argv) != 4:
        sys.exit('usage: ios-profile.py <profile.plist> <identity SHA-1> <bundle id>')
    path, identity, bundle_id = argv[1:]
    team = os.environ.get('APPLE_TEAM_ID', '')
    if not team:
        sys.exit('::error::APPLE_TEAM_ID is not set')
    with open(path, 'rb') as handle:
        profile = plistlib.load(handle)
    # plistlib reads dates as naive UTC.
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    found = problems(profile, identity, bundle_id, team, now)
    if found:
        sys.exit('::error::IOS_PROVISIONING_PROFILE_BASE64 cannot be used: ' + '; '.join(found))
    print(profile['UUID'])


if __name__ == '__main__':
    main(sys.argv)
