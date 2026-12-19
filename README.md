# Gia Phả Dòng Tộc — bản chia sẻ miễn phí

Ứng dụng web quản lý và tra cứu gia phả dạng cây cho một dòng họ: xem cây
theo đời, tìm người không dấu, tra xưng hô, đề xuất sửa thông tin có phê
duyệt, nhật ký sửa kể cả Admin, kiểm tra dữ liệu tự động, xác nhận thông
tin theo chi, nhắc ngày giỗ và in phả đồ khổ lớn 120×240 cm (hai lựa chọn
"Xuất bản in gia phả" hàng ngang và "Xuất phả đồ trực quan" theo cành).

Bản này chỉ kèm dữ liệu giả họ "Mẫu" (44 người, 9 đời) để xem thử, có
đủ các ca thường gặp: nhiều vợ, con nuôi, con nối theo mẹ, liệt sỹ, chưa
rõ còn sống hay đã mất, người ngoài họ lấy vào và nhánh đứt. Không giới
hạn số đời trên cây web. Lưu ý: bản in khổ 120×240 được thiết kế cho
khoảng 9 đời; họ nhiều đời hơn app sẽ báo không vừa khổ thay vì in chữ
quá nhỏ.

## Ảnh chụp màn hình (dữ liệu giả họ Mẫu)

Cây gia phả mở hết 9 đời:

![Cây gia phả họ Mẫu](docs/cay-gia-pha-mau.png)

Chi tiết một người (ca nhiều vợ):

![Chi tiết người họ Mẫu](docs/chi-tiet-nguoi-mau.png)

Bản in gia phả hàng ngang khổ 120×240 cm (họ Mẫu ít người nên cây nằm
giữa khổ; họ đông người cây sẽ trải rộng hơn):

![Bản in gia phả họ Mẫu](docs/ban-in-gia-pha-mau.png)

## Cần chuẩn bị

- Một máy chủ có [Coolify](https://coolify.io) + Docker (hoặc Docker Compose
  thuần). App chạy 2 container: `app` (frontend + backend Node) và `db`
  (PostgreSQL 16 riêng cho gia phả). Không cần Supabase/Vercel nữa — dữ liệu,
  đăng nhập, ảnh/ghi âm và đồng bộ realtime đều nằm trên máy của bạn.
- Một domain trỏ về máy chủ để Coolify cấp HTTPS (khuyến nghị mạnh nếu mở
  cho con cháu truy cập qua Internet, vì dữ liệu có số điện thoại/địa chỉ).
- [Node.js](https://nodejs.org) 20 trở lên nếu chạy thử trên máy cá nhân.

## Cài đặt trên Coolify

### 1. Tạo ứng dụng từ repo

Trong Coolify: **+ New → Application → Public/Private Repository**, chọn repo
này, **Build Pack: Docker Compose**, file compose là `docker-compose.yml` ở
thư mục gốc. Gán domain cho service `app` (cổng 3000). Service `db` không
gán domain, không mở cổng ra ngoài.

### 2. Đặt biến môi trường

| Biến | Bắt buộc | Ý nghĩa |
|---|---|---|
| `POSTGRES_PASSWORD` | Có | Mật khẩu PostgreSQL (chuỗi ngẫu nhiên dài; chỉ dùng nội bộ giữa 2 container) |
| `ADMIN_PASSWORD` | Có | Mật khẩu Admin lần đầu (tối thiểu 6 ký tự) |
| `MEMBER_PASSWORD` | Có | Mật khẩu Thành viên dùng chung lần đầu |
| `RESEND_API_KEY` | Không | Khóa Resend để gửi email nhắc giỗ; để trống thì chỉ nhắc trong app |
| `REMINDER_FROM_EMAIL` | Không | Địa chỉ gửi email nhắc giỗ đã xác thực trên Resend |

`ADMIN_PASSWORD`/`MEMBER_PASSWORD` chỉ dùng để tạo tài khoản khi database
còn trống. Sau đó đổi mật khẩu trong app (mục Phê duyệt → Đổi mật khẩu);
đổi hai biến này trên Coolify không còn tác dụng. Quên mật khẩu Admin thì
phải đặt lại trực tiếp trong database (bảng `users`) hoặc khôi phục từ bản
sao lưu — hãy giữ mật khẩu Admin cẩn thận.

### 3. Deploy và đăng nhập lần đầu

Bấm **Deploy**. Server tự tạo bảng (chạy `server/schema.sql`, an toàn khi
chạy lại), tạo 2 tài khoản từ biến môi trường và phục vụ web. Chưa đăng
nhập chỉ thấy dữ liệu mẫu họ "Mẫu"; đăng nhập Admin bằng mật khẩu đã đặt,
dùng nút nạp dữ liệu mẫu để xem thử, rồi xóa mẫu và nhập CSV của dòng họ
bạn (23 cột như `data/gia-pha-mau.csv`, kiểm tra trước bằng
`node scripts/validate-csv.mjs <file.csv>`, nhập qua giao diện có màn hình
So sánh trước khi lưu).

Ảnh kèm theo là bản không chữ; thay bằng ảnh của dòng họ bạn trong
`public/images/`, `public/icon-192.png`, `public/icon-512.png` rồi deploy lại.

### 4. Sao lưu (quan trọng)

Dữ liệu nằm ở 2 volume của Compose: `pgdata` (PostgreSQL) và `media`
(ảnh/ghi âm). Sao lưu định kỳ cả hai ra ngoài máy chủ, ví dụ:

```bash
# Sao lưu database (chạy trên máy chủ, thay <db-container> bằng tên container db)
docker exec <db-container> pg_dump -U giapha -d giapha -Fc > gia-pha-$(date +%F).dump
# Sao lưu ảnh/ghi âm: nén volume media (tìm đường dẫn bằng docker volume inspect)
```

Khôi phục database: `pg_restore -U giapha -d giapha --clean <file.dump>`
vào container `db`, đồng thời khôi phục thư mục media tương ứng. Nên thử
khôi phục một lần trước khi nhập dữ liệu thật. Coolify cũng có lịch sao lưu
database tích hợp nếu bạn dùng database resource riêng, nhưng bản Compose
này tự quản volume nên hãy tự đặt lịch sao lưu cho cả `pgdata` và `media`.

### Chạy thử trên máy cá nhân (không Coolify)

Cần một PostgreSQL đang chạy, rồi:

```bash
npm install
DATABASE_URL=postgres://giapha:mat-khau@localhost:5432/giapha \
ADMIN_PASSWORD=admin123 MEMBER_PASSWORD=member123 \
MEDIA_DIR=./media npm run build && npm start   # mở http://localhost:3000
```

Hoặc dùng luôn Docker Compose: đặt `POSTGRES_PASSWORD`, `ADMIN_PASSWORD`,
`MEMBER_PASSWORD` trong file `.env` rồi `docker compose up -d --build`.

Kiểm thử: `npm test` (logic thuần), `npm run test:server` (integration
backend trên PostgreSQL giả lập PGlite), `npm run build`.

## Đăng nhập

Màn hình đầu chỉ có ô mật khẩu Thành viên và nút đăng nhập Admin riêng.
Phiên đăng nhập là cookie HttpOnly do server đặt (30 ngày); server kiểm tra
vai trò cho mọi thao tác — Thành viên xem, gửi đề xuất, xác nhận thông tin,
gán mẹ cho con, tải ảnh đại diện; Admin toàn quyền. Admin đổi mật khẩu của
mình và đặt lại mật khẩu Thành viên trong app; đổi xong các phiên cũ của
vai trò đó bị đăng xuất.

Tài khoản Thành viên là tài khoản dùng chung cho cả họ, nên app không biết
chắc ai đang bấm: người có mật khẩu Thành viên có thể gõ tên người khác khi
xác nhận hay đề xuất sửa. Bù lại, mọi thay đổi đều ghi vào nhật ký (tên đã
gõ, thời gian, giá trị cũ và mới) và Admin hoàn tác được. Chỉ chia mật khẩu
Thành viên trong con cháu trong họ, và đổi mật khẩu khi nghi bị lộ.

Xuất ảnh in khổ 120×240 nên làm trên máy tính. Trên điện thoại hoặc máy
tính bảng (nhất là iPhone/iPad), ảnh khổ lớn có thể ra trắng hoặc thiếu
nét; app sẽ hiện cảnh báo khi mở mục in trên các thiết bị này.

## Giấy phép

PolyForm Noncommercial License 1.0.0 — xem file `LICENSE`. Miễn phí cho
mục đích phi thương mại (dòng họ, gia đình, cộng đồng); không dùng để
kinh doanh, bán lại hay thu phí dịch vụ trên bản này.

Bản quyền © 2026 NGUYỄN VĂN HÁN - GIA TỘC HỌ NGUYỄN - Ô CÁCH

## Ủng hộ dự án

App này miễn phí và sẽ luôn miễn phí cho mọi dòng họ. Tác giả là một người đi làm bình thường, dành nhiều tối và cuối tuần để làm ra nó, tác giả chỉ mong con cháu đời sau giữ được cội nguồn.

Tác giả biết ai cũng có lúc khó khăn, chính tác giả cũng vậy. Nhưng tác giả tin cho đi rồi sẽ nhận lại, và gia phả là thứ dòng họ nào cũng nên có.

Nếu app giúp dòng họ anh chị đỡ được công sức, anh chị có thể mời tác giả một ly cà phê. Khoản nào, dù nhỏ, cũng là động lực để tác giả tiếp tục sửa lỗi, thêm tính năng và hỗ trợ các dòng họ khác.

<img src="docs/qr-ung-ho.jpg" alt="Mã QR ủng hộ dự án" width="240">

Vietcombank – 9973987261 – NGUYEN VAN HAN

Không ủng hộ cũng không sao cả. Anh chị dùng app, giới thiệu cho dòng họ khác và báo lỗi giúp tác giả, như vậy là quý lắm rồi. Tác giả xin cảm ơn anh chị.

## Hướng dẫn cài đặt giúp – gói 699k

Không rành công nghệ mà muốn có người hướng dẫn cài đặt giúp và hướng dẫn
trưởng họ sử dụng? Gói hướng dẫn cài đặt giúp: 699.000đ (chỉ gồm cài đặt;
nhập liệu phả giấy tính riêng theo số người). Đăng ký tại form [Đăng ký cài đặt Gia phả dòng họ](https://forms.gle/jDpmctYAKMNSrrJ28).

Nếu thấy hữu ích, hãy bấm Star cho repo.
