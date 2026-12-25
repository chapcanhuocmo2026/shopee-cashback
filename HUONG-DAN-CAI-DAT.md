# Hướng dẫn cài đặt Bot Hoàn Tiền (gói Pro Max)

Tài liệu cho người không lập trình. Làm lần lượt từ trên xuống, mỗi bước chỉ làm một lần. Bạn không cần tải mã nguồn về máy: mã nằm trên GitHub, bot chạy trên Railway, mọi cài đặt làm trên trình duyệt.

**Bản mới tự cập nhật.** Bên bán đẩy bản mới lên repo GitHub của bạn, Railway tự deploy, bạn không phải làm gì. Muốn vậy thì phải giữ một điều: **không sửa code trong repo** (xem mục 9).

Dùng Antigravity: mở tài liệu này trong Antigravity và giao cho trợ lí AI câu lệnh ở mục 10. Những bước cần chính bạn làm (đăng ký tài khoản, nhập mật khẩu, quét mã QR) được đánh dấu 👤.

## 1. Cần chuẩn bị

| Thứ cần có | Dùng để làm gì |
|---|---|
| 👤 Tài khoản [GitHub](https://github.com) | Nơi chứa mã nguồn của bạn (repo riêng tư) |
| 👤 Tài khoản [Railway](https://railway.com), gói Hobby trở lên, có gắn thẻ thanh toán | Nơi bot chạy 24/7 |
| Mã `affiliate_id` của tài khoản Shopee Affiliate | Lấy ở trang cài đặt tài khoản Shopee Affiliate |
| Một tài khoản Zalo chạy bot | Nên là tài khoản phụ, không dùng Zalo chính của bạn |
| Tài khoản Zalo riêng của bạn (quản trị) | Nhận thông báo: yêu cầu rút tiền mới, lỗi… |
| Mã khoá dữ liệu hoa hồng `ADDLIVETAG_API_KEY` | Để bot báo trước số tiền hoàn ước tính khi trả link |
| 👤 Khoá API Gemini `GEMINI_API_KEY` (tuỳ chọn) | Để bot tự trả lời câu hỏi thường gặp của khách trong Zalo DM (mục 6A). Tạo miễn phí tại [aistudio.google.com](https://aistudio.google.com/apikey), không cần nạp tiền |
| 1–2 tài khoản Zalo trợ lí (tuỳ chọn) | Gửi thay khi tài khoản bot chính bị Zalo hạn chế |
| `RIOHUB_API_KEY`, `RIOHUB_CREATOR_USERNAME` (tuỳ chọn) | Chỉ khi bật TikTok Shop |
| 👤 Tài khoản Telegram (tuỳ chọn) | Tạo bot Telegram cho khách thích dùng Telegram (mục 7) |

## 2. 👤 Tạo repo GitHub và mời bên bán

1. Vào GitHub → **New repository**. Đặt tên tuỳ ý (ví dụ `bot-hoan-tien`), chọn **Private**.
2. **Không** tick "Add a README", "Add .gitignore" hay "Choose a license": repo phải trống hoàn toàn.
3. Vào repo → **Settings → Collaborators → Add people** → nhập tài khoản GitHub của bên bán, quyền **Write**.
4. Gửi đường dẫn repo cho bên bán. Bên bán đẩy mã nguồn lên; khi repo có các file (`package.json`, thư mục `src`…) là xong.

## 3. Đưa bot lên Railway

1. Railway → **New Project → Deploy from GitHub repo** → cho phép Railway truy cập GitHub → chọn repo ở mục 2.
2. Lần deploy đầu sẽ chạy nhưng chưa dùng được vì thiếu biến; không sao, làm tiếp.
3. Bấm vào service → **Settings**:
   - Build command: `npm run build`. Start command: `npm start` (thường Railway tự nhận, chỉ cần kiểm tra).
   - **Networking → Generate Domain**. Ghi lại địa chỉ, ví dụ `https://bot-hoan-tien-production.up.railway.app`.
   - Kiểm tra phần **Source**: nhánh `main`, bật tự deploy khi có thay đổi (mặc định đã bật). Đây là thứ giúp bot tự cập nhật.
4. Thêm **Volume** (chuột phải vào service → Attach Volume, hoặc **+ New → Volume**), mount path: `/app/data`. **Bắt buộc**: thiếu volume thì mọi dữ liệu (đơn, số dư, đăng nhập Zalo) mất sau mỗi lần deploy.

## 4. Biến môi trường

Service → tab **Variables** → thêm từng biến (hoặc **Raw Editor**, dán cả khối rồi sửa giá trị):

```
AFFILIATE_PROVIDER=shopee_direct
SHOPEE_AFFILIATE_ID=<mã affiliate Shopee của bạn>
ADMIN_PASSWORD=<mật khẩu vào trang quản trị, dài và khó đoán>
DASHBOARD_BASE_URL=<địa chỉ domain ở mục 3, không có dấu / ở cuối>
ZALO_GROUP_ENABLED=true
COMMISSION_LOOKUP_ENABLED=true
ADDLIVETAG_API_KEY=<mã khoá dữ liệu hoa hồng>
BRAND_NAME=<tên thương hiệu của bạn, hiện ở trang đăng nhập quản trị>
```

Bấm **Deploy** (hoặc Apply changes). Các biến khác giữ mặc định. Dữ liệu tự lưu trong `/app/data` (đúng volume ở mục 3), không cần khai báo thêm.

**Tuỳ chọn:**

- `COMMISSION_USER_SHARE_PERCENT`: % hoa hồng chia cho khách lúc khởi tạo (sửa được sau trong trang quản trị).
- `TIKTOK_ENABLED=true` + `RIOHUB_API_KEY` + `RIOHUB_CREATOR_USERNAME`: bật TikTok Shop.
- `ZALO_HELPER_SESSION_PATHS`: tài khoản trợ lí (mục 6).
- `FAQ_PROVIDER=gemini` + `GEMINI_API_KEY`: bật AI tự trả lời câu hỏi của khách trong Zalo DM (mục 6A).
- `TELEGRAM_BOT_TOKEN`: bật bot Telegram (mục 7).
- `ADMIN_ZALO_USER_ID`: mã Zalo của bạn để nhận thông báo (lấy ở mục 8).

## 5. 👤 Đăng nhập Zalo cho bot

1. Mở `https://<domain>/admin`, đăng nhập bằng `ADMIN_PASSWORD`.
2. Mở `https://<domain>/admin/zalo-dang-nhap`. Trang hiện mã QR (đợi vài giây nếu chưa có, trang tự tải lại).
3. Trên điện thoại, mở Zalo **bằng tài khoản dành cho bot** → biểu tượng quét mã → quét mã trên màn hình → bấm Đăng nhập.
4. Trang chuyển sang "✅ Đã đăng nhập". Bot nhớ phiên đăng nhập trên volume, lần deploy sau không phải quét lại.

Nếu một ngày bot không trả lời trong group, mở lại trang này: có mã QR nghĩa là Zalo đã đăng xuất bot, quét lại là xong.

## 6. Tài khoản trợ lí (tuỳ chọn, tối đa 2)

1. Thêm biến rồi deploy:
   ```
   ZALO_HELPER_SESSION_PATHS=/app/data/zalo-session-troli1.json,/app/data/zalo-session-troli2.json
   ```
2. 👤 Mở lại `/admin/zalo-dang-nhap`: có thêm ô "Trợ lí 1", "Trợ lí 2". Quét mã từng ô bằng đúng tài khoản trợ lí tương ứng.
3. Tài khoản trợ lí phải ở trong các group khách hàng giống tài khoản bot chính, và nên là phó nhóm.

## 6A. AI tự trả lời khách (tuỳ chọn)

Khi khách nhắn riêng cho bot một câu hỏi thường gặp (tỉ lệ hoa hồng, bao giờ có tiền, cách rút…), AI **chỉ phân loại câu hỏi** rồi bot gửi câu trả lời bạn đã soạn sẵn. AI không tự bịa số liệu. Câu ngoài danh sách thì bot im lặng và báo bạn qua Zalo.

1. 👤 Tạo khoá API Gemini **miễn phí** tại [aistudio.google.com/apikey](https://aistudio.google.com/apikey) (đăng nhập tài khoản Google, không cần thẻ). Gói miễn phí đủ khoảng 500 câu hỏi mỗi ngày cho mỗi mô hình, bot dùng 2 mô hình nối nhau nên khoảng 1.000 câu/ngày. Lưu ý: Google có thể dùng nội dung câu hỏi ở gói miễn phí để cải thiện sản phẩm của họ.
2. Thêm hai biến trên Railway rồi deploy lại:
   ```
   FAQ_PROVIDER=gemini
   GEMINI_API_KEY=<khoá API Gemini của bạn>
   ```
3. Vào trang quản trị → **Cài đặt** → tab **Kịch bản trả lời FAQ**: đọc và sửa câu trả lời cho hợp với bạn, bật/tắt từng chủ đề (mặc định bật 5 chủ đề an toàn).

Chưa có khoá hoặc để `FAQ_PROVIDER=off` thì bot không tự trả lời, mọi thứ khác chạy bình thường. Khoá hết hạn mức trong ngày hoặc lỗi thì bot im lặng và báo bạn, không trả lời sai cho khách. Muốn có lớp dự phòng cuối thì thêm `ANTHROPIC_API_KEY` (khoá Claude, trả phí theo mức dùng, tuỳ chọn): bot chỉ dùng khi cả hai mô hình Gemini đều lỗi. Không dán khoá API vào chat hay repo.

## 7. Bot Telegram (tuỳ chọn)

Dành cho khách thích dùng Telegram: họ gửi link và nhận thông báo đơn qua Telegram, đỡ tải cho tài khoản Zalo.

1. 👤 Mở Telegram, nhắn cho **@BotFather** → gõ `/newbot` → đặt tên hiển thị, rồi đặt username (phải kết thúc bằng `bot`, ví dụ `hoantien_abc_bot`). BotFather gửi lại một **token** dạng `123456789:AAF...`.
2. Thêm biến rồi deploy:
   ```
   TELEGRAM_BOT_TOKEN=<token BotFather gửi>
   ```
3. Kiểm tra: mở `https://t.me/<username của bot>` → bấm **Start** → gửi một link Shopee, bot trả link hoàn tiền. Gõ `xemhh` (hoặc "Kiểm tra"), bot gửi link trang cá nhân.

Cách bot Telegram hoạt động:

- **Chỉ trả lời tin nhắn riêng.** Thêm bot vào group Telegram thì bot im lặng.
- **Ví Telegram và ví Zalo tách riêng.** Cùng một người dùng cả hai thì có 2 ví, 2 trang cá nhân, rút tiền riêng từng ví; ưu đãi đơn đầu tiên tính riêng mỗi ví. Mã giới thiệu đối tác (`ref`) chỉ dùng được trên Zalo.
- Bot tự báo đơn mới, tiền về và rút tiền qua Telegram giống Zalo. Khách phải bấm **Start** trước thì bot mới nhắn được (Telegram không cho bot nhắn trước cho người chưa nhắn bot).
- Bạn tự gửi link bot cho khách (ví dụ ghim trong group Zalo). Trang Sổ tay hoàn tiền không nhắc tới Telegram.
- Token là quyền điều khiển bot: không chia sẻ. Mỗi token chỉ chạy ở một nơi; chạy hai nơi cùng lúc thì một nơi sẽ báo lỗi.
- Token sai hoặc bị thu hồi thì bot Telegram tự tắt, Zalo vẫn chạy bình thường. Xem log các dòng `[telegram]`.

## 8. Cài đặt trong trang quản trị

1. **Đổi mật khẩu** (nút "Đổi mật khẩu" ở màn đăng nhập).
2. Thêm tài khoản bot vào group Zalo khách hàng (bot nên là trưởng hoặc phó nhóm để xoá được tin rác).
3. **Cấu hình** (`/admin/settings`):
   - Tab "Thông báo nhóm Zalo": tick những group là group khách hàng. Group không tick thì bot không coi thành viên ở đó là khách.
   - Tab "Hoa hồng & rút tiền": % hoa hồng cho khách, ngưỡng rút, tên thương hiệu và nội dung trên phiếu chi trả.
   - Tab "Mẫu tin nhắn bot": câu chữ bot gửi khách, link mời vào group, video hướng dẫn.
4. **Nhận thông báo quản trị:** vào **Người dùng** (`/admin/users`), tìm tên Zalo của bạn, bấm nút sao chép cạnh mã số → đặt vào biến `ADMIN_ZALO_USER_ID` → deploy. Nên kết bạn Zalo của bạn với tài khoản bot, nếu không Zalo có thể chặn tin thông báo.

**Logo tab trình duyệt (tuỳ chọn):** bot dùng logo trung tính. Muốn logo riêng thì gửi bên bán 1 ảnh vuông, bên bán hướng dẫn đặt vào volume và biến `FAVICON_SET=/app/data/favicon`. Không thay ảnh trong repo.

## 9. Cập nhật bản mới

- Bên bán đẩy bản mới lên repo của bạn → Railway tự build và deploy (vài phút; bot gián đoạn ngắn rồi tự đăng nhập lại Zalo).
- Dữ liệu cũ (đơn, số dư, khách, cài đặt) giữ nguyên và tự chuyển sang bản mới.
- **Không sửa, không commit gì vào repo**, kể cả qua Antigravity. Repo có commit của bạn thì lần cập nhật sau bị từ chối. Mọi tuỳ chỉnh làm qua biến môi trường (mục 4) và trang quản trị (mục 8).
- Theo dõi: Railway → service → **Deployments** cho biết bản nào đang chạy và có lỗi hay không.

## 10. Câu lệnh giao cho Antigravity

Mở tài liệu này trong Antigravity rồi dán:

> Đọc file HUONG-DAN-CAI-DAT.md. Hướng dẫn tôi cài Bot Hoàn Tiền lên Railway theo đúng thứ tự các mục 2 → 8. Mỗi lần chỉ một bước; bước nào có dấu 👤 thì dừng lại chờ tôi làm xong. Không sửa, không commit, không push bất kỳ file nào trong repo (bản cập nhật do bên bán đẩy lên, sửa repo sẽ làm hỏng việc cập nhật). Không in mật khẩu hay mã khoá tôi cung cấp ra màn hình hay vào file. Nếu dùng Railway CLI thì chỉ để đặt biến môi trường, xem log và trạng thái deploy.

## 11. Lưu ý

- Mẫu tin nhắn nào bạn đã bấm **Lưu** ở `/admin/settings` thì sẽ **không** tự đổi khi có bản mới: bot dùng câu bạn đã lưu. Muốn câu mới thì sửa tay ở trang đó.
- Bot dùng tài khoản Zalo cá nhân (không phải Zalo OA), nên có rủi ro Zalo hạn chế tài khoản nếu gửi quá nhiều tin cho người lạ. Dùng tài khoản phụ và đừng gửi tin hàng loạt dày đặc.
- Không chạy cùng tài khoản Zalo của bot ở nơi khác (Zalo Web, máy tính khác chạy bot): Zalo chỉ cho 1 phiên, bot sẽ bị đăng xuất.
- Xem log khi có sự cố: Railway → service → **Deployments → View logs**.

## 12. Giai đoạn dùng thử (khi cài trước, thanh toán sau)

Mục này chỉ áp dụng khi bạn và bên bán đã thoả thuận cài chạy thử trước rồi mới thanh toán đủ.

- Quá hạn thanh toán đã thoả thuận, bên bán có thể **tạm ngưng dịch vụ** bằng cách đẩy một bản thay thế vào repo của bạn. Khi đó bot ngừng trả lời, trang ví của khách và trang quản trị cũng tạm đóng, domain hiện "Dịch vụ đang tạm ngưng".
- Dữ liệu đơn hàng và số dư nằm trên Volume của Railway, không bị xoá hay thay đổi. **Đừng xoá Volume.** Mã nguồn trước đó vẫn còn trong lịch sử repo.
- Thanh toán đủ thì bên bán bật lại đúng bản đang chạy trước đó, và không tạm ngưng theo mục này nữa.
