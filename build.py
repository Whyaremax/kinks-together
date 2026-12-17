from pathlib import Path
from zipfile import ZipFile,ZipInfo,ZIP_DEFLATED
p=Path(__file__).resolve().parent
out=p/'Mods/KinksTogether.zip'
out.parent.mkdir(exist_ok=True)
with ZipFile(out,'w') as z:
 for name in ['mod.json','KinksTogether.js']:
  data=(p/'src'/name).read_bytes().replace(b'\r\n',b'\n')
  z.writestr(ZipInfo(name),data,compress_type=ZIP_DEFLATED)
with ZipFile(out) as z:
 assert z.testzip() is None and len(z.namelist())==2
print(out)
host=p/'KinksTogether-Host.zip'
with ZipFile(host,'w',compression=ZIP_DEFLATED) as z:
 z.write(out,'Mods/KinksTogether.zip')
 z.write(p/'README.md','KinksTogether-README.md')
 z.write(p/'src/host-package.json','resources/app/package.json')
 for name in ('main.cjs','bridge.cjs','preload-fragment.cjs','relay.cjs','core.js'):
  z.write(p/'src'/name,'resources/app/kt-host/'+name)
 z.write(p/'LICENSE','resources/app/kt-host/LICENSE')
with ZipFile(host) as z:
 assert z.testzip() is None and z.read('Mods/KinksTogether.zip')==out.read_bytes()
print(host)
relay=p/'KinksTogether-Relay.zip'
with ZipFile(relay,'w',compression=ZIP_DEFLATED) as z:
 for name in ('server.cjs','relay.cjs','core.js'):
  z.write(p/'src'/name,name)
 for name in ('README.md','LICENSE'):
  z.write(p/name,name)
with ZipFile(relay) as z:
 assert z.testzip() is None
print(relay)
web=p/'KinksTogether-Web.zip'
with ZipFile(web,'w',compression=ZIP_DEFLATED) as z:
 z.write(out,'KinksTogether.zip')
 for name in ('web.cjs','kt-web.js'):
  z.write(p/'src'/name,name)
 for name in ('README.md','LICENSE'):
  z.write(p/name,name)
with ZipFile(web) as z:
 assert z.testzip() is None and z.read('KinksTogether.zip')==out.read_bytes()
print(web)
