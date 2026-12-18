# บันทึกรถเข้า-ออก (parking-log)

เว็บแอป (PWA) สำหรับจดรถเข้า-ออกแบบไม่มีบัตร ใช้สำรองตอนระบบหลักใช้ไม่ได้ — รันบนมือถือล้วน ไม่ต้องใช้คอม

- ถ่ายป้ายทะเบียน → อ่านทะเบียนด้วย OCR ในเครื่อง (PaddleOCR PP-OCRv5 ไทย, ONNX) → ตรวจ/แก้ → บันทึกเข้า
- รถออก: สแกนป้ายหรือเลือกจากรายการ → คิดค่าจอดทันที (ฟรีช่วงแรก, ปัดชั่วโมงขึ้น, ตั้งราคาได้)
- ใบสรุปปิดกะ รายวัน/รายเดือน → รูป PNG (หน้าละ 30 แถว), PDF/พิมพ์, Excel (CSV), คัดลอกข้อความ
- ข้อมูลเก็บในมือถือเครื่องนั้น (localStorage) + สำรองอัตโนมัติรายวัน 7 วัน + ส่งออก/นำเข้า CSV
- CSV เข้ากันได้กับโปรแกรม `ParkingCalc.au3` (ไฟล์ `ParkingLog.csv`)
- ใช้ออฟไลน์ได้หลังเปิดครั้งแรก (service worker)

## เปิดใช้งาน
Settings > Pages > Deploy from a branch > `main` / `(root)` แล้วเปิดลิงก์ `https://<user>.github.io/parking-log/` บนมือถือ
(ต้องเป็น https เพื่อให้เปิดกล้องได้) จากนั้นเลือก "เพิ่มลงหน้าจอหลัก"

## โครงสร้าง
- `index.html`, `css/`, `js/app.js` (UI), `js/core.js` (ค่าจอด/CSV/รายงาน), `js/ocr.js` (OCR)
- `models/` โมเดล OCR (det + rec ไทย + charset) จาก [mxaln/docscanner-ocr](https://huggingface.co/mxaln/docscanner-ocr) (Apache-2.0, ส่งออกจาก PaddleOCR)
- `vendor/` onnxruntime-web 1.31.1 (MIT)
- `sw.js` ออฟไลน์ — เปลี่ยนชื่อ `CACHE` ทุกครั้งที่แก้ไฟล์ เพื่อให้เครื่องที่ติดตั้งแล้วอัปเดต

เวอร์ชัน: ดู changelog ที่หัว `js/app.js`
