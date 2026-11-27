# Hạ tầng KCN Sông Khoai: thuộc tính và ánh xạ sang twin

Nguồn: DB `kcnsongkhoai`, schema `geogis`, khảo sát ngày 2026-11-27 bằng `scripts/survey_songkhoai_attrs.py`.
Chỉ lấy bảng quy hoạch. Bỏ nhóm 632 "Hiện trạng hạ tầng kỹ thuật" vì trùng loại với quy hoạch.

## Ánh xạ dùng trong `scripts/build_songkhoai_data.py`

`t` là loại hạ tầng mà `src/scene/utilities.js` và `src/twin/sim.js` hiểu. `p` (tên hiện khi bấm) lấy từ `tendoituon`, không có thì `phanloai`. `d` (đường kính, mm) tách từ chuỗi `D…`/`DN…` trong các cột văn bản.

### Đường (lines)

| Bảng | Điều kiện | t | Số |
|---|---|---|---|
| `qhpk_capnuoc_mangluoicapnuoc_84` | tất cả | `capnuoc` | 127 |
| `qhpk_cbkt_mangluoithoatnuocmua_84` | `phanloai in ('Cống TNM','Cống hộp nối kênh')` | `mua` | 278 |
| `qhpk_tnt_mangluoithoatnuocthai_84` | tất cả | `thai` | 84 |
| `qhpk_kcn_amata_qhmangluoiphanphoidien_l` | `phanloai like '%xây mới%' and phanloai not like '%đi nổi%' and phanloai not like '%0.4%'` | `dien` | 140 |
| `qhpk_kcn_amata_qhmangluoiphanphoidien_l` | `phanloai like '%đi nổi%'` | `dienkhong` | 12 |
| `qhpk_kcn_amata_qhmangluoichieusang_l` | `phanloai = 'Tuyến cáp chiếu sáng'` | `chieusang` | 70 |
| `qhpk_ttll_mangluoicapthongtin_84` | tất cả | `thongtin` | 29 |
| `qhpk_kcnsongkhoai_qhgt_boviadaiphancach_l` | tất cả | `bovia` | 183 |

### Điểm (points)

| Bảng | Điều kiện | t | Số |
|---|---|---|---|
| `qhpk_kcn_amata_qhcongtrinhcapdien_p` | `phanloai like 'Trạm biến áp%'` | `tba` | 16 |
| `qhpk_kcn_amata_qhcongtrinhcapdien_p` | `phanloai = 'Trạm cắt xây mới'` | `rmu` | 41 |
| `qhpk_tnt_congtrinhtntvavsmt_84` | `phanloai = 'Trạm xử lý nước thải'` | `xlnt` | 2 |
| `qhpk_tnt_congtrinhtntvavsmt_84` | `phanloai = 'Trạm bơm chuyển bậc'` | `trambom` | 11 |
| `qhpk_tnt_congtrinhtntvavsmt_84` | `phanloai = 'Hố ga thoát nước thải'` | `ga` | 55 |
| `qhpk_capnuoc_congtrinhcapnuocpccc_84` | `phanloai = 'Trụ cứu hỏa dự kiến'` | `cuuhoa` | 164 |
| `qhpk_capnuoc_congtrinhcapnuocpccc_84` | `phanloai = 'Trạm xử lý nước cấp'` | `bechua` | 2 |
| `qhpk_ttll_congtrinhthongtin_84` | `phanloai = 'Trạm BTS'` | `anten` | 6 |

### Đường giao thông và đường sắt (không phải hạ tầng ngầm)

| Bảng | Dùng làm | Cột |
|---|---|---|
| `qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongbo_l` (25) | `roads` (tim đường) | `tendoituon` → `ten`, `phanloai` → `phanloai` |
| `qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongsat_l` (6) | `rails` | không cần cột |

Bảng tim đường **không có cột độ rộng** (`dorongld`, `logioi`). `roadsFromLines` (`src/landuse.js:156-157`) dùng mặc định 10 m. Độ rộng thật nằm trong `qhpk_kcnsongkhoai_qhgt_matcatngang_l` dưới dạng nhãn chữ ("12 m"), không nối được với tim đường.

## Bỏ qua, và lý do

| Dữ liệu | Lý do |
|---|---|
| `qhpk_cbkt_mangluoithoatnuocmua_84` "Cửa xả" (566 đoạn, dài ~20 m) | Đoạn ngắn ở cửa xả, không phải điểm. Đưa vào sẽ thành 566 đoạn ống thừa. |
| `qhpk_kcn_amata_qhmangluoiphanphoidien_l` "phá dỡ" (1), 0,4 kV (18); `qhmangluoichieusang_l` "hạ thế 0.4 Kv" (20) | Không có loại `t` phù hợp: `dien` là trung thế, `chieusang` là cáp chiếu sáng. |
| `qhpk_kcn_amata_qhcongtrinhchieusang_p` (23) | 6/7 trạm biến áp trùng vị trí (< 15 m) với `qhcongtrinhcapdien_p`. Tủ chiếu sáng không có loại `t`. |
| `qhpk_cbkt_congtrinhthoatnuocmua_84` "Trạm bơm" (4) | Là trạm bơm tiêu nước mưa. `trambom` trong 3D ghi "Trạm bơm nước thải". |
| `qhpk_kcnsongkhoai_qhgt_longduong_l` (132) | Trùng hoàn toàn với "Lòng đường" trong `boviadaiphancach_l` (132/132). |
| `qhpk_ttll_congtrinhthongtin_84` "Tổng đài vệ tinh" (1), `qhpk_capnuoc_diemdaunoi_84` (3) | Không có loại `t` phù hợp. |
| Cao độ, đồng mức, san nền, mặt cắt, chỉ giới, hướng đi, điểm toạ độ | Thông tin bản vẽ, không phải công trình hạ tầng. |
| Kè (`ke`) | Không có bảng kè trong DB. |

## Điểm cần lưu ý

- **16 trạm biến áp** (Phú Hà có 4). Gồm 3 trạm 110/22 kV và 13 trạm 22/0,4 kV. Bảng "Trạm biến áp" ở module Năng lượng sẽ có 16 dòng. Kiểm bố cục ở E2E (Task 9).
- `bechua` hiện tên "Bể chứa nước" trong 3D, gán cho trạm xử lý nước cấp. Gần đúng.
- Tên đối tượng có lỗi gõ trong DB: "Tổng đài vệ tinh Sễng Khoai". Không dùng bảng này.

## Thuộc tính thô

| Bảng | Cột | Kiểu | Số giá trị khác nhau | Mẫu (tối đa 6) | Khác null |
|---|---|---|---|---|---|
| qhpk_kcn_amata_qhmangluoiphanphoidien_l | gid | integer | 171 | 1; 10; 100; 101; 102; 103 | 171 |
| qhpk_kcn_amata_qhmangluoiphanphoidien_l | objectid | bigint | 171 | 1; 10; 100; 101; 102; 103 | 171 |
| qhpk_kcn_amata_qhmangluoiphanphoidien_l | tendoituon | character varying | 8 | Tuyến 110 Kv- 2 mạch; Tuyến 110Kv- 4 mạch; Tuyến 22 Kv; Tuyến 22 Kv (GĐ1); Tuyến 22 Kv (GĐ2); Tuyến 22 Kv (GĐ3) | 37 |
| qhpk_kcn_amata_qhmangluoiphanphoidien_l | phanloai | character varying | 8 | Đường dây 0.4 Kv xây mới; Đường dây 10 Kv phá dỡ chuyển hướng; Đường dây 10 Kv xây mới hoàn trả; Đường dây 10 Kv, 35 Kv hiện trạng đi nổi; Đường dây 110 Kv hiện trạng đi nổi; Đường dây 110 Kv xây mới đi nổi | 171 |
| qhpk_kcn_amata_qhmangluoiphanphoidien_l | style | character varying | 7 | CD_04kV; CD_35HoanTra; CD_Mach1; CD_Mach3; OngTNTQH; SanNen_DongMucTK | 171 |
| qhpk_kcn_amata_qhmangluoiphanphoidien_l | chieudai | bigint | 111 | 10; 1026; 103; 1063; 1066; 108 | 171 |
| qhpk_kcn_amata_qhmangluoichieusang_l | gid | integer | 90 | 1; 10; 11; 12; 13; 14 | 90 |
| qhpk_kcn_amata_qhmangluoichieusang_l | objectid | bigint | 90 | 1; 10; 11; 12; 13; 14 | 90 |
| qhpk_kcn_amata_qhmangluoichieusang_l | phanloai | character varying | 2 | Tuyến cáp chiếu sáng; Tuyến cáp hạ thế 0.4 Kv | 90 |
| qhpk_kcn_amata_qhmangluoichieusang_l | chieudai | character varying | 82 | 10; 100; 103; 1033; 1037; 1046 | 90 |
| qhpk_kcn_amata_qhmangluoichieusang_l | style | character varying | 2 | CD_04HoanTra; CD_04kV | 90 |
| qhpk_kcn_amata_qhcongtrinhcapdien_p | gid | integer | 57 | 1; 10; 11; 12; 13; 14 | 57 |
| qhpk_kcn_amata_qhcongtrinhcapdien_p | objectid | bigint | 57 | 100; 101; 102; 103; 104; 105 | 57 |
| qhpk_kcn_amata_qhcongtrinhcapdien_p | tendoituon | character varying | 53 | RMU 1-1; RMU 1-2; RMU 1-3; RMU 1-4; RMU 1-5; RMU 2-1 | 57 |
| qhpk_kcn_amata_qhcongtrinhcapdien_p | phanloai | character varying | 3 | Trạm biến áp 110/22Kv xây mới; Trạm biến áp 22/0.4Kv xây mới; Trạm cắt xây mới | 57 |
| qhpk_kcn_amata_qhcongtrinhcapdien_p | ghichu | character varying | 3 | Dự kiến trong tương lai; TBA 110/2KV Amata 1- CS: 3x63 MVA; TBA 110/2KV Amata 2- CS: 4x63 MVA | 3 |
| qhpk_kcn_amata_qhcongtrinhcapdien_p | style | character varying | 3 | Tram_110kV_QH_DH; Tram_trung_the_QH_DH; Tu_dien_chieu_sang_2 | 57 |
| qhpk_kcn_amata_qhcongtrinhchieusang_p | gid | integer | 23 | 1; 10; 11; 12; 13; 14 | 23 |
| qhpk_kcn_amata_qhcongtrinhchieusang_p | objectid | bigint | 23 | 2; 346; 347; 348; 349; 350 | 23 |
| qhpk_kcn_amata_qhcongtrinhchieusang_p | tendoituon | character varying | 23 | TBA01-22/0.4KV; TBA02-22/0.4KV; TBA03-22/0.4KV; TBA05-22/0.4KV; TBA06-22/0.4KV; TBA07-22/0.4KV | 23 |
| qhpk_kcn_amata_qhcongtrinhchieusang_p | phanloai | character varying | 2 | Trạm biến áp 22/0.4 Kv; Tủ chiếu sáng | 23 |
| qhpk_kcn_amata_qhcongtrinhchieusang_p | style | character varying | 2 | Tram_110kV_QH_DD; Tu_dien_chieu_sang_2 | 23 |
| qhpk_kcnsongkhoai_qhgt_chigioiduongdo_l | gid | integer | 12 | 1; 10; 11; 12; 2; 3 | 12 |
| qhpk_kcnsongkhoai_qhgt_chigioiduongdo_l | objectid | numeric | 12 | 76; 77; 78; 79; 80; 81 | 12 |
| qhpk_kcnsongkhoai_qhgt_chigioiduongdo_l | tendoituon | character varying | 1 | Chỉ giới đường đỏ | 12 |
| qhpk_kcnsongkhoai_qhgt_chigioiduongdo_l | shape_leng | numeric | 12 | 1122.453295639810221; 1164.220343117022821; 1284.642795901261479; 1336.381605809888015; 1391.757418492819852; 1418.511494386371851 | 12 |
| qhpk_kcnsongkhoai_qhgt_huongdi_l | gid | integer | 7 | 1; 2; 3; 4; 5; 6 | 7 |
| qhpk_kcnsongkhoai_qhgt_huongdi_l | objectid | numeric | 7 | 162; 191; 31; 32; 33; 34 | 7 |
| qhpk_kcnsongkhoai_qhgt_huongdi_l | tendoituon | character varying | 1 | Hướng đi | 7 |
| qhpk_kcnsongkhoai_qhgt_huongdi_l | ghichu | character varying | 4 | ĐI CẢNG ĐÌNH VŨ; ĐI CAO TỐC HẢI PHONGD - HẠ LONG; ĐI QUỐC LỘ 10; ĐI QUỐC LỘ 18 | 6 |
| qhpk_kcnsongkhoai_qhgt_huongdi_l | shape_leng | numeric | 7 | 169.593563851636873; 169.593993367042373; 339.187968582077474; 39.571789595534945; 497.475342924366828; 565.312865652782421 | 7 |
| qhpk_kcnsongkhoai_qhgt_longduong_l | gid | integer | 132 | 1; 10; 100; 101; 102; 103 | 132 |
| qhpk_kcnsongkhoai_qhgt_longduong_l | objectid | numeric | 132 | 1; 10; 100; 101; 102; 103 | 132 |
| qhpk_kcnsongkhoai_qhgt_longduong_l | tendoituon | character varying | 1 | Lòng đường | 132 |
| qhpk_kcnsongkhoai_qhgt_longduong_l | shape_leng | numeric | 128 | 0.120215014549735; 0.476336226382430; 1.000000891058939; 10.749955855863123; 10.749955857685299; 10.749977377835368 | 132 |
| qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongbo_l | gid | integer | 25 | 1; 10; 11; 12; 13; 14 | 25 |
| qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongbo_l | objectid | numeric | 25 | 1; 2; 237; 238; 239; 240 | 25 |
| qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongbo_l | tendoituon | character varying | 3 | ĐƯỜNG TỈNH LỘ 331; ĐƯỜNG TỈNH LỘ 338; TUYẾN ĐƯỜNG BÊ TÔNG HOÀN TRẢ | 3 |
| qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongbo_l | phanloai | character varying | 1 | Tim đường quy hoạch | 25 |
| qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongbo_l | ghichu | character varying | 2 | CHIỀU DÀI : 556,60M. DIỆN TÍCH: 3072M2. ; ĐƯỜNG TỈNH LỘ 331 | 2 |
| qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongbo_l | shape_leng | numeric | 25 | 1079.463136692560965; 1254.241795976285175; 1554.544351341430684; 211.062979644933648; 2210.169223227908333; 229.971907735581937 | 25 |
| qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongsat_l | gid | integer | 6 | 1; 2; 3; 4; 5; 6 | 6 |
| qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongsat_l | objectid | numeric | 6 | 1; 2; 3; 4; 5; 6 | 6 |
| qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongsat_l | tendoituon | character varying | 1 | Tuyến dường sắt đô thị dự kiến | 6 |
| qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongsat_l | ghichu | character varying | 1 | ĐƯỜNG SẮT ĐÔ THỊ THEO QHT | 6 |
| qhpk_kcnsongkhoai_qhgt_mangluoigiaothongduongsat_l | shape_leng | numeric | 3 | 1530.216397825622607; 281.636404700769390; 7319.649823767180351 | 6 |
| qhpk_kcnsongkhoai_qhgt_boviadaiphancach_l | gid | integer | 183 | 1; 10; 100; 101; 102; 103 | 183 |
| qhpk_kcnsongkhoai_qhgt_boviadaiphancach_l | objectid | numeric | 183 | 100; 101; 102; 107; 108; 109 | 183 |
| qhpk_kcnsongkhoai_qhgt_boviadaiphancach_l | tendoituon | character varying | 3 | Bán kính bó vỉa; Giải phân cách; Lòng đường | 183 |
| qhpk_kcnsongkhoai_qhgt_boviadaiphancach_l | ghichu | character varying | 1 | R12 | 27 |
| qhpk_kcnsongkhoai_qhgt_boviadaiphancach_l | shape_leng | numeric | 177 | 0.120215014549735; 0.476336226382430; 1.000000891058939; 10.749955855863123; 10.749955857685299; 10.749977377835368 | 183 |
| qhpk_kcnsongkhoai_qhgt_matcatngang_l | gid | integer | 138 | 1; 10; 100; 101; 102; 103 | 138 |
| qhpk_kcnsongkhoai_qhgt_matcatngang_l | objectid | numeric | 138 | 378; 379; 380; 381; 382; 383 | 138 |
| qhpk_kcnsongkhoai_qhgt_matcatngang_l | tendoituon | character varying | 2 | Ký hiệu mặt cắt; Thông số chiều rộng | 138 |
| qhpk_kcnsongkhoai_qhgt_matcatngang_l | phanloai | character varying | 2 | mc; thongso | 138 |
| qhpk_kcnsongkhoai_qhgt_matcatngang_l | ghichu | character varying | 31 | 10 m; 10.5 m; 103 m; 11; 12; 12 m | 130 |
| qhpk_kcnsongkhoai_qhgt_matcatngang_l | shape_leng | numeric | 138 | 0.499976839310555; 0.499980408905650; 0.500055647511125; 0.500056037164161; 10.360548126119635; 10.360608011061789 | 138 |
| qhgt_bankinhboviabankinhtimduong_p | gid | integer | 8 | 1; 2; 3; 4; 5; 6 | 8 |
| qhgt_bankinhboviabankinhtimduong_p | objectid | numeric | 8 | 1; 2; 3; 4; 5; 6 | 8 |
| qhgt_bankinhboviabankinhtimduong_p | tendoituon | character varying | 1 | Thông số đường cong nằm | 8 |
| qhgt_bankinhboviabankinhtimduong_p | phanloai | character varying | 1 | AC-GT-Yeutocong | 8 |
| qhgt_bankinhboviabankinhtimduong_p | k | character varying | 8 | K=102.21; K=112.01; K=27.64; K=29.80; K=43.23; K=43.61 | 8 |
| qhgt_bankinhboviabankinhtimduong_p | p | character varying | 8 | T=16.54; T=18.44; T=22.21; T=23.30; T=38.41; T=51.29 | 8 |
| qhgt_bankinhboviabankinhtimduong_p | t | character varying | 8 | P=19.84; P=2.59; P=2.62; P=3.17; P=5.16; P=5.95 | 8 |
| qhgt_bankinhboviabankinhtimduong_p | r | character varying | 7 | R=178.00; R=20.00; R=282.99; R=50.00; R=500.00; R=70 | 8 |
| qhgt_bankinhboviabankinhtimduong_p | a | character varying | 8 | A=11d43'; A=15d27'; A=32d27'; A=36d3'; A=49d59'; A=77d38' | 8 |
| qhpk_kcnsongkhoai_qhgt_chigioixaydung_l | gid | integer | 50 | 1; 10; 11; 12; 13; 14 | 50 |
| qhpk_kcnsongkhoai_qhgt_chigioixaydung_l | phanloai | character varying | 1 | Chỉ giới xây dựng | 50 |
| qhpk_kcnsongkhoai_qhgt_chigioixaydung_l | shape_leng | numeric | 50 | 100.83751469100; 11.26230050390; 11.99998201860; 11.99999233320; 1132.93821363000; 12.00000290350 | 50 |
| qhpk_kcnsongkhoai_qhgt_diemcaodo | gid | integer | 31 | 1; 10; 11; 12; 13; 14 | 31 |
| qhpk_kcnsongkhoai_qhgt_diemcaodo | objectid | numeric | 31 | 32; 33; 34; 35; 36; 37 | 31 |
| qhpk_kcnsongkhoai_qhgt_diemcaodo | tendoituon | character varying | 31 | *U380; *U381; *U382; *U383; *U384; *U385 | 31 |
| qhpk_kcnsongkhoai_qhgt_diemcaodo | phanloai | character varying | 1 | Điểm cao độ | 31 |
| qhpk_kcnsongkhoai_qhgt_diemcaodo | tk | double precision | 7 | 2.1; 3.1; 3.2; 4.2; 5.29; 7.73 | 31 |
| qhpk_kcnsongkhoai_qhgt_diemcaodo | tn | double precision | 24 | -0.37; -0.74; 0.16; 0.21; 0.25; 0.39 | 31 |
| qhpk_kcnsongkhoai_qhgt_diemtoadotimduongchuyenhuong | gid | integer | 16 | 1; 10; 11; 12; 13; 14 | 16 |
| qhpk_kcnsongkhoai_qhgt_diemtoadotimduongchuyenhuong | objectid | numeric | 16 | 1; 10; 11; 12; 13; 14 | 16 |
| qhpk_kcnsongkhoai_qhgt_diemtoadotimduongchuyenhuong | tendoituon | character varying | 1 | Điểm tọa độ tim đường | 16 |
| qhpk_kcnsongkhoai_qhgt_diemtoadotimduongchuyenhuong | sh | character varying | 16 | N1; N10; N11; N12; N13; N14 | 16 |
| qhpk_kcnsongkhoai_qhgt_diemtoadotimduongchuyenhuong | x | numeric | 16 | 400698.880000000004657; 401197.580000000016298; 401249.969999999972060; 401285.590000000025611; 401571.320000000006985; 402116.169999999983702 | 16 |
| qhpk_kcnsongkhoai_qhgt_diemtoadotimduongchuyenhuong | y | numeric | 16 | 2319934.149999999906868; 2320179.870000000111759; 2320247.330000000074506; 2320261.450000000186265; 2320394.270000000018626; 2320460.959999999962747 | 16 |
| qhpk_cbkt_caodocongtnm_84 | gid | integer | 31 | 1; 10; 11; 12; 13; 14 | 31 |
| qhpk_cbkt_caodocongtnm_84 | objectid | bigint | 31 | 1; 10; 11; 12; 13; 14 | 31 |
| qhpk_cbkt_caodocongtnm_84 | phanloai | character varying | 1 | Cao độ | 31 |
| qhpk_cbkt_caodocongtnm_84 | cdtk | character varying | 7 | 2.10; 3.10; 3.20; 4.20; 5.29; 7.73 | 31 |
| qhpk_cbkt_caodocongtnm_84 | cdtn | character varying | 24 | -0.37; -0.74; 0.16; 0.21; 0.25; 0.39 | 31 |
| qhpk_cbkt_congtrinhthoatnuocmua_84 | gid | integer | 4 | 1; 2; 3; 4 | 4 |
| qhpk_cbkt_congtrinhthoatnuocmua_84 | objectid | bigint | 4 | 1; 2; 3; 4 | 4 |
| qhpk_cbkt_congtrinhthoatnuocmua_84 | phanloai | character varying | 1 | Trạm bơm | 4 |
| qhpk_cbkt_congtrinhthoatnuocmua_84 | ghichu | character varying | 4 | TRẠM BƠM 1, CÔNG SUẤT:4.5 m3/s, DIỆN TÍC; TRẠM BƠM 2, CÔNG SUẤT:4.86 m3/s, DIỆN TÍ; TRẠM BƠM 3, CÔNG SUẤT:8.0-10.0 m3/s, DIỆ; TRẠM BƠM 4, CÔNG SUẤT: 3.68 m3/s, DIỆN T | 4 |
| qhpk_cbkt_congtrinhthoatnuocmua_84 | style | character varying | 1 | Tram_bom_tieu_QH_DD | 4 |
| qhpk_cbkt_huongthoatnuocmua_84 | gid | integer | 737 | 1; 10; 100; 101; 102; 103 | 737 |
| qhpk_cbkt_huongthoatnuocmua_84 | objectid | bigint | 737 | 1; 10; 100; 101; 102; 103 | 737 |
| qhpk_cbkt_huongthoatnuocmua_84 | shape_leng | numeric | 602 | 11.8043745831; 11.8044051272; 11.8044071658; 11.8044152700; 11.8044218322; 11.8044390871 | 737 |
| qhpk_cbkt_huongthoatnuocmua_84 | style | character varying | 1 | DM_con | 737 |
| qhpk_cbkt_mangluoithoatnuocmua_84 | gid | integer | 844 | 1; 10; 100; 101; 102; 103 | 844 |
| qhpk_cbkt_mangluoithoatnuocmua_84 | objectid | bigint | 844 | 1; 10; 100; 101; 102; 103 | 844 |
| qhpk_cbkt_mangluoithoatnuocmua_84 | phanloai | character varying | 3 | Cống hộp nối kênh; Cống TNM; Cửa xả | 844 |
| qhpk_cbkt_mangluoithoatnuocmua_84 | ghichu | character varying | 120 | (BxH:1.5x1.5m); L=79.00; (BxH:1.5x1.5m); L=83.00; (BxH:1.5x1.5m); L=84.00; (BxH:1.5x1.5m); L=89.00; (BxH:2.0x2.0m); L=84.00; (BxH:2.0x2.0m); L=87.00 | 550 |
| qhpk_cbkt_mangluoithoatnuocmua_84 | shape_leng | numeric | 727 | 0.0520132672192; 100.000014627; 100.000042919; 100.000045936; 101.167443646; 101.366918368 | 844 |
| qhpk_cbkt_mangluoithoatnuocmua_84 | style | character varying | 2 | DuongThuyTrongNuoc; OngTNTQH | 844 |
| qhpk_cbkt_matnuoc_84 | gid | integer | 142 | 1; 10; 100; 101; 102; 103 | 142 |
| qhpk_cbkt_matnuoc_84 | objectid | bigint | 142 | 1; 10; 100; 101; 102; 103 | 142 |
| qhpk_cbkt_matnuoc_84 | phanloai | character varying | 2 | Hồ nước; Sông suối | 142 |
| qhpk_cbkt_matnuoc_84 | shape_leng | numeric | 76 | 1004.36924184; 1038.50675943; 1041.21264153; 1048.58452452; 1050.22370594; 1052.53100377 | 142 |
| qhpk_cbkt_matnuoc_84 | shape_area | numeric | 76 | 1003.10154299; 10272.6684848; 10649.5826953; 113657.932519; 1190.70442877; 1200.71846640 | 142 |
| qhpk_cbkt_matnuoc_84 | style | character varying | 2 | DAT_KHAC_Honuoc_HT; DAT_KHAC_Songsuoi_HT | 142 |
| qhpk_ttll_congtrinhthongtin_84 | gid | integer | 7 | 1; 2; 3; 4; 5; 6 | 7 |
| qhpk_ttll_congtrinhthongtin_84 | objectid | bigint | 7 | 1; 2; 3; 4; 5; 6 | 7 |
| qhpk_ttll_congtrinhthongtin_84 | tendoituon | character varying | 1 | Tổng đài vệ tinh Sễng Khoai | 1 |
| qhpk_ttll_congtrinhthongtin_84 | phanloai | character varying | 2 | Tổng đài vệ tinh; Trạm BTS | 7 |
| qhpk_ttll_congtrinhthongtin_84 | dungluong | character varying | 1 | 10000 lines | 1 |
| qhpk_ttll_congtrinhthongtin_84 | style | character varying | 2 | Cot_anten_QH_DD; Tong_dai_buu_dien_QH_DD | 7 |
| qhpk_ttll_mangluoicapthongtin_84 | gid | integer | 29 | 1; 10; 11; 12; 13; 14 | 29 |
| qhpk_ttll_mangluoicapthongtin_84 | objectid | bigint | 29 | 1; 10; 11; 12; 13; 14 | 29 |
| qhpk_ttll_mangluoicapthongtin_84 | tendoituon | character varying | 1 | Hào cáp 4 UPVC D110 HI3P | 29 |
| qhpk_ttll_mangluoicapthongtin_84 | phanloai | character varying | 1 | 4 ống nhựa UPVC D110  đi dưới hè, cây xa | 29 |
| qhpk_ttll_mangluoicapthongtin_84 | chieudai | character varying | 29 | L=1000M; L=1006M; L=1036M; L=1063M; L=1176M; L=1193M | 29 |
| qhpk_ttll_mangluoicapthongtin_84 | shape_leng | numeric | 29 | 1017.48091572; 1080.88193752; 1082.55843171; 1096.38055016; 1163.13875800; 1193.84803193 | 29 |
| qhpk_ttll_mangluoicapthongtin_84 | style | character varying | 1 | CapTTLLNoiQH | 29 |
| qhpk_capnuoc_congtrinhcapnuocpccc_84 | gid | integer | 166 | 1; 10; 100; 101; 102; 103 | 166 |
| qhpk_capnuoc_congtrinhcapnuocpccc_84 | objectid | bigint | 166 | 1; 10; 100; 101; 102; 103 | 166 |
| qhpk_capnuoc_congtrinhcapnuocpccc_84 | phanloai | character varying | 2 | Trạm xử lý nước cấp; Trụ cứu hỏa dự kiến | 166 |
| qhpk_capnuoc_congtrinhcapnuocpccc_84 | ghichu | character varying | 2 | Trạm xử lý nước cấp số 1; Trạm xử lý nước cấp số 2 | 2 |
| qhpk_capnuoc_congtrinhcapnuocpccc_84 | style | character varying | 2 | Hong_cuu_hoa; Nhamay_nuoc_QH_DD | 166 |
| qhpk_capnuoc_diemdaunoi_84 | gid | integer | 3 | 1; 2; 3 | 3 |
| qhpk_capnuoc_diemdaunoi_84 | objectid | bigint | 3 | 1; 2; 3 | 3 |
| qhpk_capnuoc_diemdaunoi_84 | phanloai | character varying | 1 | Điểm đầu nối | 3 |
| qhpk_capnuoc_diemdaunoi_84 | ghichu | character varying | 2 | ĐIỂM ĐẤU NỐI CẤP NƯỚC THÔ CỦA ĐƯỜNG ỐNG ; TRẠM BƠM NƯỚC THÔ CẤP CHO 2 NHÀ MÁY NƯỚC | 3 |
| qhpk_capnuoc_diemdaunoi_84 | style | character varying | 1 | Dai_nuoc_be_chua_nuoc_QH_DH | 3 |
| qhpk_capnuoc_mangluoicapnuoc_84 | gid | integer | 127 | 1; 10; 100; 101; 102; 103 | 127 |
| qhpk_capnuoc_mangluoicapnuoc_84 | objectid | bigint | 127 | 1; 10; 100; 101; 102; 103 | 127 |
| qhpk_capnuoc_mangluoicapnuoc_84 | phanloai | character varying | 5 | Ống cấp nước phân phối quy hoạch; Ống cấp nước tái sử dụng D110; Ống cấp nước tái sử dụng D160; Ống cấp nước tái sử dụng D75; Ống cấp nước thô quy hoạch | 127 |
| qhpk_capnuoc_mangluoicapnuoc_84 | ghichu | character varying | 2 | Tuyến ống dẫn nước thô D360 dẫn nước thô; Tuyến ống dẫn nước thô HDPE DN500 đầu nố | 6 |
| qhpk_capnuoc_mangluoicapnuoc_84 | thongtin | character varying | 93 | DN160-L108M; DN160-L113M; DN160-L74M; DN160-L89M; DN315-L162M; DN500-L139M | 99 |
| qhpk_capnuoc_mangluoicapnuoc_84 | shape_leng | numeric | 127 | 10.2948000003; 1010.36835138; 102.568369861; 103.695110158; 103.959804770; 104.741297562 | 127 |
| qhpk_capnuoc_mangluoicapnuoc_84 | style | character varying | 3 | DuongSatDoThi; OngDanNuocSach; OngDanNuocSachQH | 127 |
| qhpk_tnt_caodocongtnt_84 | gid | integer | 57 | 1; 10; 11; 12; 13; 14 | 57 |
| qhpk_tnt_caodocongtnt_84 | objectid | bigint | 57 | 1; 10; 11; 12; 13; 14 | 57 |
| qhpk_tnt_caodocongtnt_84 | tendoituon | character varying | 54 | 2T1; A1.01; A1.28; AA.1; AA.14; AA.2 | 57 |
| qhpk_tnt_caodocongtnt_84 | phanloai | character varying | 1 | Cao độ cống | 57 |
| qhpk_tnt_caodocongtnt_84 | caodomat | character varying | 18 | 2.27; 2.38; 2.56; 2.57; 2.62; 2.63 | 57 |
| qhpk_tnt_caodocongtnt_84 | caododay | character varying | 39 | -0.12; -0.2; -0.26; -0.32; -0.37; -0.47 | 57 |
| qhpk_tnt_congtrinhtntvavsmt_84 | gid | integer | 68 | 1; 10; 11; 12; 13; 14 | 68 |
| qhpk_tnt_congtrinhtntvavsmt_84 | objectid | bigint | 68 | 1; 10; 11; 12; 13; 14 | 68 |
| qhpk_tnt_congtrinhtntvavsmt_84 | tendoituon | character varying | 13 | Trạm bơm chuyển bậc số 1; Trạm bơm chuyển bậc số 10; Trạm bơm chuyển bậc số 11; Trạm bơm chuyển bậc số 2; Trạm bơm chuyển bậc số 3; Trạm bơm chuyển bậc số 4 | 13 |
| qhpk_tnt_congtrinhtntvavsmt_84 | phanloai | character varying | 3 | Hố ga thoát nước thải; Trạm bơm chuyển bậc; Trạm xử lý nước thải | 68 |
| qhpk_tnt_congtrinhtntvavsmt_84 | ghichu | character varying | 13 | Công suất 1600 M3/NGĐ; Công suất 1800 M3/NGĐ; Công suất 2500 M3/NGĐ; Công suất 2700 M3/NGĐ; Công suất 2750 M3/NGĐ; Công suất 4500 M3/NGĐ | 13 |
| qhpk_tnt_congtrinhtntvavsmt_84 | style | character varying | 3 | Ho_ga_thoat_nuoc_thai; Tram_bom_QH_DD; Tram_xu_ly_nuoc_thai_QH_DD | 68 |
| qhpk_tnt_mangluoithoatnuocthai_84 | gid | integer | 84 | 1; 10; 11; 12; 13; 14 | 84 |
| qhpk_tnt_mangluoithoatnuocthai_84 | objectid | bigint | 84 | 100; 101; 102; 103; 104; 105 | 84 |
| qhpk_tnt_mangluoithoatnuocthai_84 | tendoituon | character varying | 9 | Cống thoát nước; Cống thoát nước D110; Cống thoát nước D160; Cống thoát nước D200; Cống thoát nước D250; Cống thoát nước D300 | 84 |
| qhpk_tnt_mangluoithoatnuocthai_84 | phanloai | character varying | 2 | Cống thoát nước thải; Cống thoát nước thải có áp | 84 |
| qhpk_tnt_mangluoithoatnuocthai_84 | chieudai | character varying | 53 | L=1092M; L=110M; L=111M; L=114M; L=119M; L=121M | 62 |
| qhpk_tnt_mangluoithoatnuocthai_84 | duongkinh | character varying | 8 | D110; D160; D200; D250; D300; D350 | 74 |
| qhpk_tnt_mangluoithoatnuocthai_84 | shape_leng | numeric | 84 | 0.0226565661101; 10.1031523352; 106.559199118; 1092.24271394; 110.438404311; 110.499795333 | 84 |
| qhpk_tnt_mangluoithoatnuocthai_84 | style | character varying | 2 | OngTNT; OngTNTQH | 84 |
| qhpk_cbkt_dongmucthietke_84 | gid | integer | 49 | 1; 10; 11; 12; 13; 14 | 49 |
| qhpk_cbkt_dongmucthietke_84 | objectid | bigint | 49 | 1; 10; 11; 12; 13; 14 | 49 |
| qhpk_cbkt_dongmucthietke_84 | phanloai | character varying | 1 | Đường đồng mức san nền | 49 |
| qhpk_cbkt_dongmucthietke_84 | caododdm | character varying | 7 | 2.10; 2.20; 2.30; 2.40; 3.20; 3.30 | 48 |
| qhpk_cbkt_dongmucthietke_84 | shape_leng | numeric | 49 | 1050.06635403; 1196.03457445; 124.557116970; 128.146544401; 1332.31604654; 1357.88329294 | 49 |
| qhpk_cbkt_dongmucthietke_84 | style | character varying | 1 | DM_cai | 49 |
| qhpk_cbkt_phanvungsannen_84 | gid | integer | 17 | 1; 10; 11; 12; 13; 14 | 17 |
| qhpk_cbkt_phanvungsannen_84 | objectid | bigint | 17 | 1; 10; 11; 12; 13; 14 | 17 |
| qhpk_cbkt_phanvungsannen_84 | phanloai | character varying | 1 | Khu đất san nền | 17 |
| qhpk_cbkt_phanvungsannen_84 | kl | character varying | 17 | -22.71; -39.63; -44.92; -7.12; 13.04; 1421.23 | 17 |
| qhpk_cbkt_phanvungsannen_84 | htb | character varying | 17 | -0.78; -1.31; -1.71; -4.68; 0.46; 0.58 | 17 |
| qhpk_cbkt_phanvungsannen_84 | dt | character varying | 17 | 1136.93; 15.12; 16.64; 19.72; 22.06; 23.17 | 17 |
| qhpk_cbkt_phanvungsannen_84 | lo | character varying | 17 | Lô1; Lô10; Lô11; Lô12; Lô13; Lô14 | 17 |
| qhpk_cbkt_phanvungsannen_84 | shape_leng | numeric | 17 | 1105.43500610; 1252.66832994; 1323.50319919; 1596.57215076; 1856.47921193; 2223.97011176 | 17 |
| qhpk_cbkt_phanvungsannen_84 | shape_area | numeric | 17 | 1137043.27814; 151169.591111; 166392.225874; 197168.143103; 220623.575109; 231799.266332 | 17 |
| qhpk_cbkt_phanvungsannen_84 | style | character varying | 1 | DXD_dat_cay_xanh_the_duc_the_thao_HT | 17 |
