# Koni Chạy

Koni chạy dọc bờ hồ trong nắng chiều: nhảy qua thùng rác, nấm và đá, cúi dưới con ong, nhặt sao. Càng chạy xa trời càng về tối, và đèn lồng bên đường sáng lên khi Koni đi qua.

Trong Kon Hub (`target\studio\KonEngine.exe`), chọn thẻ **Koni Chạy**. Hoặc chạy từ thư mục gốc:

```powershell
target\konengine\KonLive.exe v2\games\kon_chay
```

Game nạp lại ngay khi lưu một tệp `.kon`, không cần đóng cửa sổ.

| Phím | Tác dụng |
| --- | --- |
| Space, W, ↑ hoặc chuột trái | Nhảy. Giữ lâu thì nhảy cao hơn. |
| Giữ S, ↓ hoặc chuột phải | Cúi chạy. Đang bay thì rơi nhanh hơn. |
| P | Tạm dừng |
| M | Tắt hoặc bật tiếng |
| B | Koni tự chạy (không tính kỷ lục) |
| F2 | Đổi chất lượng hình: cao, vừa, thấp |
| Esc | Thoát |

Mỗi mét được 1 điểm, mỗi ngôi sao được 5 điểm. Kỷ lục lưu ở `target/konengine/kon_chay/game.save`.

| Tệp | Nội dung |
| --- | --- |
| `rules.kon` | Luật chơi. Không vẽ gì, nên thử được mà không cần cửa sổ. |
| `course.kon` | Con đường ven hồ: đất, cầu gỗ, cây, đèn lồng, chướng ngại vật |
| `show.kon` | Dáng và nét mặt của Koni, máy quay, ánh chiều |
| `words.kon` | Chữ trên màn hình |
| `game.kon` | Các hàm KonLive gọi, và phím bấm |
| `shot.kon` | Chụp hình không cần cửa sổ |
| `rules_test.kon` | Thử luật chơi và âm thanh |

Koni, cửa sổ và âm thanh nằm ở `v2/games/koni`, dùng chung với `v2/games/koni_lake`. Cách vẽ nằm trong engine, ở `v2/engine/game3d`. Mọi âm thanh do `koni/sound.kon` tạo ra bằng mã. Hình của Koni (`target/koni/koni.bin`, `koni.rgba`) do `v2/games/koni/bake_koni.kon` tạo từ `koni.glb`.
