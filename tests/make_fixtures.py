from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED
from xml.sax.saxutils import escape

root = Path(__file__).parent / "fixtures"
root.mkdir(exist_ok=True)
with ZipFile(root/"sample.epub","w",ZIP_DEFLATED) as z:
    z.writestr("mimetype","application/epub+zip",compress_type=ZIP_STORED)
    z.writestr("META-INF/container.xml",'''<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>''')
    z.writestr("OEBPS/content.opf",'''<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:booknest-test</dc:identifier><dc:title>느리게 읽는 마음</dc:title><dc:language>ko</dc:language><dc:creator>예시 작가</dc:creator><meta property="dcterms:modified">2026-12-08T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="chapter1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="chapter2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>''')
    z.writestr("OEBPS/nav.xhtml",'''<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>목차</title></head><body><nav epub:type="toc"><ol><li><a href="chapter1.xhtml">1. 한 문장에 머무는 일</a></li><li><a href="chapter2.xhtml">2. 나의 속도로</a></li></ol></nav></body></html>''')
    paragraphs = ['책을 펼치면 세상의 속도가 조금 느려진다. 창밖으로 지나가던 풍경도, 하루 동안 쌓인 생각도 잠시 제자리에 머문다. 우리는 그렇게 한 문장 앞에 앉는다.',
    '빠르게 읽는 것보다 오래 기억하는 일이 좋아졌다. 마음에 닿는 문장을 만나면 페이지를 넘기지 않고 가만히 바라보았다. 그 문장이 오늘의 나에게 무슨 말을 건네는지 기다렸다.',
    '어떤 책은 먼 곳으로 데려가고, 어떤 책은 지금 내가 있는 자리를 새롭게 보여준다. 어제와 같은 방, 같은 의자에 앉아 있어도 책을 덮은 뒤의 풍경은 조금 달라져 있다.',
    '잠깐의 여백이면 충분했다. 따뜻한 차 한 잔과 창가의 빛, 그리고 아직 읽지 않은 몇 장의 종이. 그 사이에서 나의 시간은 다시 나의 것이 되었다.']
    for i in (1,2):
        body = ''.join('<p>'+escape(text)+'</p>' for text in paragraphs*5)
        z.writestr(f"OEBPS/chapter{i}.xhtml",f'''<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>한 문장에 머무는 일</title></head><body><h1>{i}. 한 문장에 머무는 일</h1><p>※ 렌더링 검증을 위해 만든 가상 도서입니다.</p>{body}<script>window.top.__epubScriptExecuted=true</script></body></html>''')

# Small, standards-compliant 3-page PDF fixture, without external generators.
objects = [b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Count 3 /Kids [3 0 R 5 0 R 7 0 R] >>']
for n in range(3):
    stream = f'BT /F1 25 Tf 60 740 Td (BookNest PDF test - Page {n+1}) Tj 0 -55 Td /F1 14 Tf (Native online / offline reader verification) Tj ET'.encode()
    objects.extend([f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 9 0 R >> >> /Contents {4+n*2} 0 R >>'.encode(),
                    f'<< /Length {len(stream)} >>\nstream\n'.encode()+stream+b'\nendstream'])
objects.append(b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
out=bytearray(b'%PDF-1.4\n'); offsets=[0]
for i,obj in enumerate(objects,1):
    offsets.append(len(out));out.extend(f'{i} 0 obj\n'.encode()+obj+b'\nendobj\n')
xref=len(out);out.extend(f'xref\n0 {len(offsets)}\n0000000000 65535 f \n'.encode())
for offset in offsets[1:]:out.extend(f'{offset:010d} 00000 n \n'.encode())
out.extend(f'trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF'.encode())
(root/'sample.pdf').write_bytes(out)
print('Created EPUB/PDF fixtures')
