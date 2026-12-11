// Dashboard: không gọi API nào. Chỉ kiểm tra đã đăng nhập (chưa thì về login), hiện tên
// người dùng và gắn nút đăng xuất. Các thẻ là link thường sang trang của từng tính năng.

import { initProtectedPage } from '/common/auth.js';

await initProtectedPage();
