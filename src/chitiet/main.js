// Trang chi tiết — khung chờ đợt 3. Đọc ?du-an=&ct= (link "Xem chi tiết" của thẻ công trình) và hiện lại (chỉ textContent).
const q = new URLSearchParams(location.search);
const show = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v || '—'; };
show('du-an', q.get('du-an'));
show('ct', q.get('ct'));
document.title = q.get('ct') ? `Chi tiết ${q.get('ct')} — đợt 3` : 'Xem chi tiết — đợt 3';
