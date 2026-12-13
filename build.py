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
