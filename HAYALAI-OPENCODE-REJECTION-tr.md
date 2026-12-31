# Yerel OpenCode operatör kararı (Batch 19)
Önceki kuyruğun bir işi yalnız yerel operatörün reddetmesi artık destekleniyor. Bu **başlatılmış görevi iptal etme** değildir. Telefon uygulamasında yeni yetki veya HTTP durum değişikliği yoktur.

Node 24, ayrılmış yetkisiz operatör hesabı, mevcut güvenilir yapılandırma:
```sh
node --experimental-strip-types server/hayalai/openCodeOperatorQueue.mjs inspect /absolute/operator-config.json TASK_UUID
node --experimental-strip-types server/hayalai/openCodeOperatorQueue.mjs reject /absolute/operator-config.json TASK_UUID EXACT_REVIEWED_SHA256
```
- Yalnız geçerli, izinli, bekleyen ve tam SHA-256 kimliği aynı olan bir görev reddedilir.
- Çalıştırıcıyla aynı özel (wx) kalıcı durum dosyası kullanılır. Çalıştırma veya reddetme eşzamanlı yarışında yalnız bir karar kazanabilir. Makbuz üzerinde işlem sonucu doğrulansa da iş başlatılmaz, silinmez, yeniden denenmez; ham görev korunur.
- Reddedilen durum kimliği, mevcut kimlik doğrulamalı GET liste/durum ve yerel geçmiş üzerinden güvenli biçimde görülebilir. Rejected terminal durumudur; pending/started/exited'a çevrilmez. Başlamış veya belirsiz iş reddedilemez. Ham metin/çıktı HTTP'de açılmaz. Sonuç özet uç noktası yalnız gerçek terminal çalıştırma sonuçları için geçerlidir.
- Güncellenmiş gateway ve mobil sürüm birlikte kullanılmalıdır: eski istemci yeni rejected durumunu geçersiz olarak güvenli biçimde reddedecektir.
- Sunucuda, gerçek modelde/ücretli sağlayıcıda, GitHub'da veya Android cihazda işlem yapılmamıştır; çevrimdışı gerçek dosya/handler testleri kullanılmıştır.
