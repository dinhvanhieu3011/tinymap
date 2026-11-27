"""Sinh file Excel danh mục dữ liệu đề nghị chủ đầu tư KCN Sông Khoai cung cấp.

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

LEVELS = {
    1: ("Mức 1", "Cần có để bản sao 3D đúng hiện trạng", "FDE2E2"),
    2: ("Mức 2", "Nên có để bản sao 3D chi tiết, đầy đủ", "FEF3C7"),
    3: ("Mức 3", "Để twin dùng số liệu thật (không bắt buộc cho bản sao 3D)", "DBEAFE"),
}

# (mức, dữ liệu, dùng để làm gì, định dạng mong muốn, tối thiểu chấp nhận)
ITEMS = [
    (1, "Danh sách lô và tình trạng: mã lô, diện tích, tình trạng (trống, đã ký, đang xây, đang vận hành), năm đưa vào vận hành",
     "Xác định lô nào dựng theo hiện trạng, lô nào là \"Demo\". Hiện chỉ suy ra được từ ảnh.",
     "Excel, mỗi lô một dòng", "Bản đồ phân lô có tô màu theo tình trạng (PDF)"),
    (1, "Bảng đối chiếu mã lô giữa hệ thống của Amata và quy hoạch phân khu",
     "Ghép đúng số liệu của Amata vào từng lô trên sa bàn. Trong quy hoạch có 108 lô chưa có ký hiệu.",
     "Excel 2 cột: mã Amata, mã quy hoạch", "Bản đồ phân lô có ghi mã lô (PDF)"),
    (1, "Tổng mặt bằng hiện trạng (hoàn công) toàn khu: ranh lô, nhà xưởng đã xây, đường, hồ, kênh",
     "Vẽ đúng vị trí và kích thước công trình. Ảnh vệ tinh hiện có chỉ đạt khoảng 4,5 m/điểm ảnh.",
     "DWG có toạ độ (ghi rõ hệ toạ độ VN-2000 hoặc WGS84)", "PDF tổng mặt bằng có tỉ lệ"),
    (1, "Hồ sơ các công trình hạ tầng chính: Trạm XLNT số 1 và 2, Trạm xử lý nước cấp số 1 và 2, Trạm biến áp 110 kV Amata 1 và 2, Văn phòng Amata, các trạm bơm, đê và cống chống lũ",
     "Dựng các công trình này ở mức chi tiết cao: bể, máy biến áp, khung giàn, nhà điều hành",
     "Mô hình 3D (IFC, Revit, SketchUp hoặc GLB)", "Bản vẽ mặt bằng, mặt đứng, mặt cắt có kích thước (DWG hoặc PDF)"),
    (1, "Ảnh drone mới nhất: ảnh chụp thẳng đứng toàn khu và ảnh chụp chéo các công trình hạ tầng",
     "Cập nhật hiện trạng. Ảnh chụp chéo có toạ độ còn dùng để dựng mô hình 3D tự động.",
     "Ảnh trực giao (orthophoto) GeoTIFF; ảnh gốc JPG còn dữ liệu GPS", "Ảnh JPG gốc từ drone, không chỉnh sửa"),
    (2, "Thông số nhà xưởng đã xây (từ giấy phép xây dựng): chiều cao, số tầng, kiểu mái, diện tích xây dựng",
     "Dựng đúng chiều cao. Hiện đang lấy mặc định 8–13 m.",
     "Excel theo mã lô", "Bản sao trang thông số trong giấy phép xây dựng"),
    (2, "Ranh các giai đoạn 1–5 và các đợt cho thuê đất",
     "Tô màu sa bàn theo giai đoạn và tỷ lệ lấp đầy. Hiện chỉ căn được gần đúng từ ảnh trong brochure.",
     "DWG hoặc Shapefile", "PDF có tỉ lệ"),
    (2, "Vị trí các điểm vận hành: cổng, bãi đỗ xe (số chỗ), camera, trạm cứu hoả, đầu báo cháy, trạm cân, nhà bảo vệ",
     "Hiện trên sa bàn và twin. Các mục An ninh, Giao thông hiện đang ghi \"Chưa có dữ liệu\".",
     "Excel có toạ độ, hoặc DWG", "Đánh dấu trên tổng mặt bằng (PDF)"),
    (2, "Mặt bằng cảnh quan và cây xanh đã trồng: vị trí, loại cây, thảm cỏ",
     "Dựng lô cây xanh đúng mật độ thực tế (thảm cỏ hay cây kín)",
     "DWG", "Ảnh chụp các dải cây xanh"),
    (2, "Tên và logo doanh nghiệp được phép hiển thị trên từng lô",
     "Ghi nhãn trên sa bàn",
     "Excel và file logo (PNG hoặc SVG)", "Danh sách tên doanh nghiệp theo lô"),
    (3, "Điện tiêu thụ theo trạm biến áp và theo lô",
     "Thay số liệu mô phỏng ở mục Năng lượng",
     "API hoặc file xuất định kỳ", "Excel theo tháng, 12 tháng gần nhất"),
    (3, "Nước cấp, nước thải và quan trắc đầu vào, đầu ra XLNT (COD, BOD₅, TSS, pH, lưu lượng)",
     "Thay số liệu mô phỏng ở mục Môi trường",
     "API của trạm quan trắc tự động", "Báo cáo quan trắc định kỳ (PDF hoặc Excel)"),
    (3, "Luồng camera hoặc hệ thống SCADA",
     "Hiện camera thật trong twin",
     "Luồng RTSP hoặc HLS, kèm quyền truy cập", "Không có"),
    (4, "Cho phép dùng ảnh drone và ảnh trong brochure trên website amatavn.com",
     "Ảnh dùng để xác định hiện trạng và làm ảnh tham khảo trên sa bàn", "Văn bản đồng ý", "Email xác nhận"),
    (4, "Cho phép dùng tour VR360 (khaosat.datvangvietnam.net/amata): ảnh 360 và video. Tour này do đơn vị khác thực hiện, cần cho biết đầu mối liên hệ.",
     "Ghim ảnh 360 và phát video drone trên sa bàn", "Văn bản đồng ý, đầu mối liên hệ", "Email xác nhận"),
    (4, "Phạm vi được phép công bố: nội bộ, trình diễn với khách hàng, hay công khai",
     "Quyết định cách ẩn tên doanh nghiệp và số liệu", "Văn bản xác nhận", "Email xác nhận"),
    (1, "Bản đồ quy hoạch điều chỉnh mới nhất: tổng mặt bằng sử dụng đất theo QĐ 158/QĐ-BQLKKT (08/7/2025, phân khu 1/2000) "
        "và QĐ 482 (2025, chi tiết 1/500); đề nghị cập nhật CSDL kcnsongkhoai theo bản này",
     "CSDL đang dùng có thể còn theo bản trước điều chỉnh (714 ha). Bản 2025 (686,82 ha) đổi vị trí các lô trạm XLNT, cấp nước, "
     "hồ điều hoà, trạm bơm giai đoạn 3, bỏ đường nội bộ GĐ3, dời kênh 12 m, thêm 3 bãi xe, thêm TBA dự phòng ở HT-05. "
     "Sai bản quy hoạch thì ranh lô trên sa bàn lệch thực tế.",
     "Shapefile/GeoPackage hoặc DWG có toạ độ (cùng cấu trúc lớp với CSDL hiện có)", "PDF bản vẽ tổng mặt bằng sử dụng đất có tỉ lệ"),
    (2, "Quy trình gửi bản vẽ hoàn công / giấy phép xây dựng khi mỗi nhà máy hoàn thành",
     "Cập nhật sa bàn theo từng công trình (đổi lô từ Demo sang Đã xây, đúng hình và chiều cao) mà không phải chờ bay drone.",
     "Thư mục chia sẻ, mỗi công trình một bộ: tổng mặt bằng DWG, GPXD, biên bản nghiệm thu", "Email kèm PDF khi có công trình mới"),
]

# Dùng tạm từ dữ liệu hiện có: số thứ tự mục trong ITEMS -> (cách dùng tạm, mức đáp ứng tạm)
TEMP = {
    1: ("Đối chiếu ảnh drone 05/2026, VR360 10/2025, vệ tinh 01/2025–01/2026: 25 lô đã xây (17 nhà xưởng, văn phòng CC-01, "
        "HT-01, HT-02, HT-06, HT-07, HT-08, 2 hồ); 16 lô chưa chắc (đang thi công).", "Một phần"),
    2: ("Không thay được. Tạm dùng mã quy hoạch; 108 lô thiếu mã được đặt mã tạm có hậu tố -S (vd. CD-S001).", "Chưa có"),
    3: ("Đang vẽ hình từng công trình của 25 lô đã xây từ mặt nhìn xuống của ảnh VR360 (căn bằng điểm mốc, sai số vài mét); "
        "lô xa ảnh 360 vẽ theo ảnh vệ tinh.", "Một phần"),
    4: ("QĐ 1/500 (2023) gán chức năng lô HT. GPXD TBA Amata 2 (HT-06): 7 hạng mục. GPXD Trạm xử lý nước số 1 (HT-02): "
        "7 hạng mục giai đoạn 3. Ảnh drone trạm XLNT số 1. Các trạm khác chưa có kích thước.", "Một phần"),
    5: ("12 video 4K và 18 ảnh 360 của tour VR360 (10/2025); 1 ảnh drone 05/2026. Không có ảnh trực giao, không có "
        "GPS từng ảnh, nên chưa dựng mô hình 3D tự động được.", "Một phần"),
    6: ("Quy hoạch: mật độ xây dựng 70%, tầng cao 10–40 m cho lô CN. Hiện dùng chiều cao mặc định 8–13 m theo diện "
        "tích mái.", "Một phần"),
    7: ("", "Chưa có"),
    8: ("QĐ 1/500: 04 trạm bơm thoát nước mưa và hồ điều hoà. CSDL hạ tầng: 164 trụ cứu hoả. Cổng, camera, bãi xe "
        "chưa có; twin đang ghi \"Chưa có dữ liệu\".", "Một phần"),
    9: ("Quy hoạch: lô cây xanh, dải cây xanh cách ly trục Đông–Tây và Bắc–Nam (QĐ 1/500). Ảnh VR360/drone cho biết "
        "mật độ thực tế (thảm cỏ hay cây kín).", "Một phần"),
    10: ("", "Chưa có"),
    11: ("Công suất TBA công bố (189 MVA, 126 MVA). Số liệu tiêu thụ trong twin là GIẢ LẬP.", "Giả lập"),
    12: ("Công suất cấp nước, XLNT công bố; quy chuẩn xả QCVN 40:2011 cột B (QĐ 1/500). Số liệu quan trắc trong twin "
         "là GIẢ LẬP.", "Giả lập"),
    13: ("Ô camera đang phát video drone của tour VR360 (không trực tiếp).", "Thay thế"),
    14: ("", "Chưa có"),
    15: ("", "Chưa có"),
    16: ("", "Chưa có"),
    17: ("Đang dùng CSDL kcnsongkhoai (bản trước điều chỉnh). Đã có văn bản QĐ 482 (amatavn.com) nhưng không kèm bản đồ.", "Một phần"),
    18: ("Đã có trên amatavn.com: GPXD TBA Amata 2, GPXD + nghiệm thu Trạm xử lý nước số 1. Chưa có của các nhà máy.", "Một phần"),
}
# Mục không cần cho mục tiêu hiện tại (bản sao 3D chi tiết): giai đoạn (7), tên doanh nghiệp (10), quyền sử dụng (14–16)
DROP = {7, 10, 14, 15, 16}
ROWS = [(it, TEMP[n]) for n, it in enumerate(ITEMS, start=1) if n not in DROP]
ROWS.sort(key=lambda r: r[0][0])  # nhóm theo mức (ổn định: giữ thứ tự trong cùng mức)
COVER = {"Chưa có": "FCA5A5", "Một phần": "FDE68A", "Giả lập": "BFDBFE", "Thay thế": "BFDBFE"}

HAVE = [
    ("Quy hoạch sử dụng đất, ranh giới, giao thông, hạ tầng kỹ thuật theo quy hoạch phân khu", "CSDL kcnsongkhoai, 46 lớp bản đồ"),
    ("Tour VR360 tháng 10/2025: 18 ảnh 360, 12 video", "khaosat.datvangvietnam.net/amata"),
    ("Ảnh drone tháng 05/2026 và brochure 2026", "amatavn.com"),
    ("Thông số hạ tầng công bố: TBA 1 là 189 MVA, TBA 2 là 126 MVA; cấp nước 27.000 m³/ngày; XLNT 16.000 m³/ngày", "amatavn.com, brochure 2026"),
    ("QĐ phê duyệt quy hoạch chi tiết 1/500: chức năng từng lô hạ tầng (HT-01..HT-08), mật độ xây dựng, 04 trạm bơm", "amatavn.com"),
    ("Giấy phép xây dựng TBA 110 kV Amata 2 (lô HT-06): kích thước và chiều cao 6 hạng mục", "amatavn.com"),
    ("Giấy phép xây dựng Trạm xử lý nước số 1 (lô HT-02): 7 hạng mục giai đoạn 3; biên bản nghiệm thu hoàn thành 26/5/2025", "amatavn.com"),
    ("Văn bản QĐ 158/QĐ-BQLKKT (2025) và QĐ 482 (2025) điều chỉnh quy hoạch: nội dung điều chỉnh (không kèm bản đồ)", "amatavn.com"),
    ("Các quyết định và giấy phép khác đã công khai", "amatavn.com"),
]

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
    ws["A1"] = "KCN Sông Khoai (Amata City Hạ Long): danh mục dữ liệu đề nghị cung cấp"
    ws["A1"].font = Font(bold=True, size=14)
    ws["A2"] = ("Mục đích: dựng bản sao 3D chi tiết của KCN Sông Khoai (sa bàn số). Quy hoạch sử dụng đất làm nền; "
                "lô đã xây dựng đúng hiện trạng, lô chưa xây dựng theo quy hoạch, có ghi chú \"Demo\". "
                "Nếu chưa có định dạng mong muốn, có thể gửi theo cột \"Tối thiểu chấp nhận\". "
                "Cột \"Đang dùng tạm\" cho biết sa bàn đang dựng tạm từ nguồn nào trong lúc chờ dữ liệu.")
    ws["A2"].alignment = WRAP
    ws.merge_cells("A1:M1")
    ws.merge_cells("A2:M2")
    ws.row_dimensions[2].height = 48

    cols = [("STT", 6), ("Mức", 9), ("Dữ liệu", 46), ("Dùng để làm gì", 40), ("Định dạng mong muốn", 28),
            ("Tối thiểu chấp nhận", 28), ("Đang dùng tạm (dữ liệu hiện có)", 52), ("Mức đáp ứng tạm", 14),
            ("Trạng thái", 18), ("Người phụ trách (CĐT)", 20), ("Ngày nhận", 12),
            ("Tên file nhận được", 26), ("Ghi chú", 28)]
    header(ws, 4, cols)
    r = 5
    for i, ((lv, data, why, fmt, minimum), (temp, cover)) in enumerate(ROWS, start=1):
        fill = PatternFill("solid", fgColor=LEVELS[lv][2])
        vals = [i, LEVELS[lv][0], data, why, fmt, minimum, temp, cover, STATUSES[0], "", "", "", ""]
        for j, v in enumerate(vals, start=1):
            c = ws.cell(row=r, column=j, value=v)
            c.border = BORDER
            c.alignment = CENTER if j in (1, 2, 8, 9, 11) else WRAP
            if j <= 2:
                c.fill = fill
        ws.cell(row=r, column=8).fill = PatternFill("solid", fgColor=COVER[cover])
        ws.cell(row=r, column=11).number_format = "DD/MM/YYYY"
        r += 1
    last = r - 1
    dv = DataValidation(type="list", formula1='"' + ",".join(STATUSES) + '"', allow_blank=True)
    dv.error, dv.errorTitle = "Chọn một trạng thái trong danh sách", "Trạng thái không hợp lệ"
    ws.add_data_validation(dv)
    dv.add(f"I5:I{last}")
    dd = DataValidation(type="date", allow_blank=True)
    ws.add_data_validation(dd)
    dd.add(f"K5:K{last}")
    ws.freeze_panes = "D5"
    ws.auto_filter.ref = f"A4:M{last}"

    # chú giải mức
    r = last + 2
    ws.cell(row=r, column=2, value="Chú giải mức").font = Font(bold=True)
    for lv, (name, desc, color) in LEVELS.items():
        r += 1
        a = ws.cell(row=r, column=2, value=name)
        a.fill, a.border, a.alignment = PatternFill("solid", fgColor=color), BORDER, CENTER
        b = ws.cell(row=r, column=3, value=desc)
        b.border = BORDER

    # tổng hợp tiến độ
    r += 2
    ws.cell(row=r, column=2, value="Tiến độ").font = Font(bold=True)
    for st in STATUSES:
        r += 1
        ws.cell(row=r, column=3, value=st).border = BORDER
        c = ws.cell(row=r, column=4, value=f'=COUNTIF($I$5:$I${last},C{r})')
        c.border, c.alignment = BORDER, Alignment(horizontal="left")

    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_title_rows = "4:4"

    # ---- Sheet 2: đã có ----
    ws2 = wb.create_sheet("Đã có")
    ws2["A1"] = "Đã có, không cần cung cấp lại"
    ws2["A1"].font = Font(bold=True, size=13)
    header(ws2, 3, [("STT", 6), ("Dữ liệu", 70), ("Nguồn", 36)])
    for i, (data, src) in enumerate(HAVE, start=1):
        for j, v in enumerate([i, data, src], start=1):
            c = ws2.cell(row=3 + i, column=j, value=v)
            c.border, c.alignment = BORDER, CENTER if j == 1 else WRAP

    # ---- Sheet 3: cách gửi ----
    ws3 = wb.create_sheet("Cách gửi")
    ws3.column_dimensions["A"].width = 100
    ws3["A1"] = "Cách gửi"
    ws3["A1"].font = Font(bold=True, size=13)
    for i, line in enumerate([
        "Đặt tên file theo mã lô khi có thể, ví dụ CN-XL-09_GPXD.pdf.",
        "Với bản vẽ có toạ độ, ghi rõ hệ toạ độ và kinh tuyến trục.",
        "Ghi số thứ tự (cột STT ở sheet Danh mục) vào tên thư mục hoặc email để đối chiếu.",
        "Cập nhật cột Trạng thái, Ngày nhận, Tên file nhận được ở sheet Danh mục khi nhận dữ liệu.",
    ], start=3):
        ws3.cell(row=i, column=1, value="• " + line).alignment = WRAP

    wb.save(OUT)
    print(f"Ghi {OUT} ({len(ROWS)} mục)")


if __name__ == "__main__":
    main()
