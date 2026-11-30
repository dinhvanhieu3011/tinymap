"""Sinh file Excel danh mục dữ liệu đề nghị chủ đầu tư KCN Sông Khoai cung cấp (bản cô đọng).

Nguồn nội dung: docs/songkhoai-du-lieu-can-xin.md (giữ hai bản khớp nhau khi sửa).
Chạy: python -X utf8 scripts/make_songkhoai_data_request_xlsx.py
Ra:   docs/songkhoai-du-lieu-can-xin.xlsx
"""
import pathlib

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

OUT = pathlib.Path(__file__).resolve().parents[1] / "docs" / "songkhoai-du-lieu-can-xin.xlsx"

LEVELS = {"Cần": "FDE2E2", "Nên có": "FEF3C7"}

# Các lớp cần trong bản đồ quy hoạch điều chỉnh 2025 (theo cấu trúc CSDL kcnsongkhoai hiện có)
QH_LAYERS = [
    "Ranh giới quy hoạch",
    "Sử dụng đất: ranh lô, ký hiệu lô, chức năng, diện tích, mật độ xây dựng, tầng cao, chỉ giới xây dựng",
    "Giao thông: tim đường, lòng đường, vỉa hè, dải phân cách, chỉ giới đường đỏ, mặt cắt ngang, bãi đỗ xe",
    "San nền, thoát nước mưa: cao độ san nền, mạng lưới cống, hồ điều hoà, kênh, mặt nước, trạm bơm, đê",
    "Cấp nước: mạng lưới, trụ cứu hoả, trạm cấp nước",
    "Thoát nước thải: mạng lưới, trạm bơm, trạm XLNT",
    "Cấp điện, chiếu sáng: trạm biến áp, đường dây, mạng chiếu sáng",
    "Thông tin liên lạc: mạng lưới, công trình",
    "Cây xanh, mặt nước",
]

# (mức, dữ liệu, dùng để làm gì, định dạng mong muốn, tối thiểu chấp nhận)
ITEMS = [
    ("Cần", "Tổng mặt bằng hiện trạng (hoàn công) toàn khu: ranh lô, đường, hồ, kênh, cổng, bãi xe; từng công trình "
            "đã xây kèm chiều cao, số tầng (theo giấy phép xây dựng)",
     "Đặt đúng vị trí, kích thước và chiều cao công trình",
     "DWG có toạ độ (ghi rõ hệ toạ độ)", "PDF có tỉ lệ"),
    ("Cần", "Bản đồ quy hoạch điều chỉnh 2025 (QĐ 158/QĐ-BQLKKT và QĐ 482), gồm các lớp:\n"
            + "\n".join("• " + x for x in QH_LAYERS),
     "Làm nền ranh lô. Dữ liệu đang dùng là bản trước điều chỉnh (714 ha, bản mới 686,82 ha)",
     "Shapefile/GeoPackage hoặc DWG có toạ độ", "PDF có tỉ lệ"),
    ("Cần", "Bản vẽ tất cả công trình hạ tầng, càng đầy đủ càng tốt: Trạm XLNT số 1 và 2, Trạm xử lý nước cấp "
            "số 1 và 2, TBA 110 kV Amata 1 và 2, văn phòng Amata, các trạm bơm, hồ điều hoà, đê và cống chống lũ. "
            "Gồm cả công trình đã có giấy phép xây dựng (giấy phép chỉ có kích thước tổng)",
     "Dựng chi tiết bể, đường ống, máy biến áp, khung giàn, nhà điều hành",
     "Mô hình 3D (IFC, Revit, SketchUp hoặc GLB), kèm hồ sơ hoàn công DWG",
     "Mặt bằng, mặt đứng, mặt cắt có kích thước (DWG hoặc PDF)"),
    ("Nên có", "Mô hình hoặc hồ sơ hoàn công từng nhà máy đã xây (nếu Amata có hoặc xin được từ doanh nghiệp)",
     "Dựng chi tiết nhà xưởng: kiểu mái, mặt đứng, công trình phụ trong lô",
     "Mô hình 3D (IFC, Revit, SketchUp hoặc GLB)", "Mặt bằng, mặt đứng có kích thước (DWG hoặc PDF)"),
    ("Nên có", "Ảnh drone mới: ảnh trực giao toàn khu, ảnh chụp chéo các công trình hạ tầng",
     "Xác định lô đã xây và lô \"Demo\"; cập nhật hiện trạng; dựng mô hình 3D từ ảnh",
     "GeoTIFF; ảnh gốc JPG còn GPS", "Ảnh JPG gốc"),
]

HAVE = [
    ("Quy hoạch phân khu: sử dụng đất, giao thông, hạ tầng kỹ thuật", "CSDL kcnsongkhoai"),
    ("Tour VR360 10/2025, ảnh drone 05/2026, brochure 2026", "khaosat.datvangvietnam.net/amata, amatavn.com"),
    ("QĐ quy hoạch chi tiết 1/500; văn bản QĐ 158 và QĐ 482 (không kèm bản đồ)", "amatavn.com"),
    ("GPXD TBA 110 kV Amata 2 (HT-06); GPXD và nghiệm thu Trạm xử lý nước số 1 (HT-02)", "amatavn.com"),
]

NOTE = ("Mục đích: dựng bản sao 3D KCN Sông Khoai. Lô đã xây dựng đúng hiện trạng, lô chưa xây dựng theo quy hoạch "
        "(ghi \"Demo\"). Chưa có định dạng mong muốn thì gửi theo cột \"Tối thiểu chấp nhận\". "
        "Đặt tên file theo STT hoặc mã lô (vd. 1_TongMatBang.dwg, CN-XL-09_GPXD.pdf). "
        "Chưa cần lúc này: số liệu điện, nước, quan trắc, camera.")

STATUSES = ["Chưa gửi yêu cầu", "Đã gửi yêu cầu", "Đã nhận một phần", "Đã nhận đủ", "Không có"]

THIN = Side(style="thin", color="9CA3AF")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
HEAD_FILL = PatternFill("solid", fgColor="1F4E79")
HEAD_FONT = Font(bold=True, color="FFFFFF")
WRAP = Alignment(wrap_text=True, vertical="top")
CENTER = Alignment(wrap_text=True, vertical="top", horizontal="center")


def header(ws, row, cols):
    for i, (name, width) in enumerate(cols, start=1):
        c = ws.cell(row=row, column=i, value=name)
        c.font, c.fill, c.border = HEAD_FONT, HEAD_FILL, BORDER
        c.alignment = Alignment(wrap_text=True, vertical="center", horizontal="center")
        ws.column_dimensions[get_column_letter(i)].width = width
    ws.row_dimensions[row].height = 32


def main():
    wb = Workbook()

    # ---- Sheet 1: danh mục ----
    ws = wb.active
    ws.title = "Danh mục"
    ws["A1"] = "KCN Sông Khoai (Amata City Hạ Long): dữ liệu đề nghị cung cấp"
    ws["A1"].font = Font(bold=True, size=14)
    ws["A2"] = NOTE
    ws["A2"].alignment = WRAP
    ws.merge_cells("A1:I1")
    ws.merge_cells("A2:I2")
    ws.row_dimensions[2].height = 48

    cols = [("STT", 6), ("Mức", 9), ("Dữ liệu", 50), ("Dùng để làm gì", 38), ("Định dạng mong muốn", 28),
            ("Tối thiểu chấp nhận", 28), ("Trạng thái", 18), ("Ngày nhận", 12), ("Ghi chú (tên file nhận)", 30)]
    header(ws, 4, cols)
    r = 5
    for i, (lv, data, why, fmt, minimum) in enumerate(ITEMS, start=1):
        for j, v in enumerate([i, lv, data, why, fmt, minimum, STATUSES[0], "", ""], start=1):
            c = ws.cell(row=r, column=j, value=v)
            c.border = BORDER
            c.alignment = CENTER if j in (1, 2, 7, 8) else WRAP
            if j <= 2:
                c.fill = PatternFill("solid", fgColor=LEVELS[lv])
        ws.cell(row=r, column=8).number_format = "DD/MM/YYYY"
        r += 1
    last = r - 1
    dv = DataValidation(type="list", formula1='"' + ",".join(STATUSES) + '"', allow_blank=True)
    dv.error, dv.errorTitle = "Chọn một trạng thái trong danh sách", "Trạng thái không hợp lệ"
    ws.add_data_validation(dv)
    dv.add(f"G5:G{last}")
    dd = DataValidation(type="date", allow_blank=True)
    ws.add_data_validation(dd)
    dd.add(f"H5:H{last}")
    ws.freeze_panes = "D5"

    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_title_rows = "4:4"

    # ---- Sheet 2: đã có ----
    ws2 = wb.create_sheet("Đã có")
    ws2["A1"] = "Đã có, không cần gửi lại"
    ws2["A1"].font = Font(bold=True, size=13)
    header(ws2, 3, [("STT", 6), ("Dữ liệu", 70), ("Nguồn", 40)])
    for i, (data, src) in enumerate(HAVE, start=1):
        for j, v in enumerate([i, data, src], start=1):
            c = ws2.cell(row=3 + i, column=j, value=v)
            c.border, c.alignment = BORDER, CENTER if j == 1 else WRAP

    wb.save(OUT)
    print(f"Ghi {OUT} ({len(ITEMS)} mục)")


if __name__ == "__main__":
    main()
