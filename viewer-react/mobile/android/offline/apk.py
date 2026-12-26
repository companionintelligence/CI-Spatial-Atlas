"""Build the native Android navigation edition using only the local SDK. No Gradle resolution."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pack import compile_assets

here = Path(__file__).resolve().parent
sdk = Path(os.environ['ANDROID_HOME'])
tools = sdk/'build-tools/36.0.0'
android = sdk/'platforms/android-36/android.jar'
arg = argparse.ArgumentParser(description=__doc__)
arg.add_argument('catalog', type=Path)
arg.add_argument('output', type=Path)
arg.add_argument('--keystore', type=Path, help='For sideloading only. Supply CI_APK_PASSWORD in the environment.')
arg.add_argument('--alias', default='ci-navigation')
opts = arg.parse_args()
ns = 'http://schemas.android.com/apk/res/android'
ET.register_namespace('android',ns)
a = '{'+ns+'}'
res = here.parent/'app/src/main/res'
name = ET.parse(res/'values/strings.xml').find("./string[@name='package_name']").text.split('.')[-1]
if name not in ('atlas','compass'):
    raise ValueError('Unknown app')
manifest = ET.parse(here/'src/main/AndroidManifest.xml')
root = manifest.getroot()
root.set('package','com.companionintelligence.'+name+'.offline')
root.set(a+'versionCode','1')
root.set(a+'versionName','1.0-test')
app = root.find('application')
app.set(a+'label',name.title()+' Offline')
app.set(a+'allowBackup','false')
app.set(a+'fullBackupContent','false')
app.set(a+'usesCleartextTraffic','false')
app.set(a+'icon','@mipmap/ic_launcher')
activity = app.find('activity')
activity.set(a+'exported','true')
intent = ET.SubElement(activity,'intent-filter')
ET.SubElement(intent,'action',{a+'name':'android.intent.action.MAIN'})
ET.SubElement(intent,'category',{a+'name':'android.intent.category.LAUNCHER'})
for perm in root.findall('uses-permission'):
    if perm.get(a+'name').split('.')[-1] not in {
        'ACCESS_FINE_LOCATION','ACCESS_COARSE_LOCATION','FOREGROUND_SERVICE_LOCATION',
        'FOREGROUND_SERVICE','POST_NOTIFICATIONS','WAKE_LOCK'
    }:
        raise ValueError('Private build permission mismatch')


def run(*cmd):
    subprocess.run([str(v) for v in cmd],check=True)


opts.output.parent.mkdir(parents=True,exist_ok=True)
with tempfile.TemporaryDirectory() as tmp:
    b = Path(tmp)
    compile_assets(opts.catalog,b/'assets')
    manifest.write(b/'AndroidManifest.xml', encoding='utf-8', xml_declaration=True)
    (b/'res/mipmap-xxxhdpi').mkdir(parents=True)
    shutil.copyfile(res/'mipmap-xxxhdpi/ic_launcher.png',b/'res/mipmap-xxxhdpi/ic_launcher.png')
    run(tools/'aapt2','compile','--dir',b/'res','-o',b/'res.zip')
    run(tools/'aapt2','link','-I',android,'--manifest',b/'AndroidManifest.xml',
        '--min-sdk-version','26','--target-sdk-version','36','-0','pngs',
        '-A',b/'assets',b/'res.zip','-o',b/'base.apk')
    (b/'classes').mkdir()
    run('javac','-encoding','UTF-8','-source','8','-target','8','-Xlint:-options',
        '-bootclasspath',str(android)+os.pathsep+str(tools/'core-lambda-stubs.jar'),
        '-d',b/'classes',*sorted((here/'src/main/java').rglob('*.java')))
    run(tools/'d8','--release','--min-api','26','--lib',android,'--output',b,
        *sorted((b/'classes').rglob('*.class')))
    with zipfile.ZipFile(b/'base.apk','a') as z:
        z.write(b/'classes.dex','classes.dex')
    run(tools/'zipalign','-p','4',b/'base.apk',b/'aligned.apk')
    if opts.keystore:
        run(tools/'apksigner','sign','--ks',opts.keystore,'--ks-key-alias',opts.alias,
            '--ks-pass','env:CI_APK_PASSWORD','--out',b/'signed.apk',b/'aligned.apk')
        run(tools/'apksigner','verify',b/'signed.apk')
        shutil.copyfile(b/'signed.apk',opts.output)
    else:
        shutil.copyfile(b/'aligned.apk',opts.output)
    run(tools/'aapt','dump','permissions',opts.output)
