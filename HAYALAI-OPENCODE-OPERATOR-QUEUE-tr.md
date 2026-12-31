# HayalAI OpenCode yerel operatör kuyruğu

OpenCode görevi telefon uygulamasından güvenli worker gateway'e yalnızca **hazırlanmak** üzere gönderilir. Yeni yerel operatör komutları, aynı güvenilen ve kısıtlı Linux hesabında bekleyen görevleri incelemeyi kolaylaştırır. HTTP'den görevi çalıştıran, onaylayan veya iptal eden yeni bir uç nokta bulunmaz.

## Yerel kullanım

Önce mevcut OpenCode worker kurulum rehberindeki ayrılmış, tek sahibin erişebildiği dizinleri ve yapılandırmayı oluşturun. Operatör yapılandırmasında mevcut runner/gateway alanları birlikte bulunmalıdır: `incomingDir`, `stateDir`, `workspaceRoot`, `binary`, `projects`, `models`, `timeoutMs`. Üçüncü taraf kod çalıştırma için host düzeyinde izole ve atılabilir iş kopyası, gözden geçirilmiş OpenCode izinleri, kısıtlı kimlik bilgileri ve harcama bütçesi gereklidir. Bu araç kendi başına bir işletim sistemi sandbox'ı değildir.

Node.js 24 ile, örnekteki yerel yapılandırma yolunu ve görev kimliğini kendinize göre değiştirerek:

```sh
node --experimental-strip-types server/hayalai/openCodeOperatorQueue.mjs list /absolute/operator-config.json
node --experimental-strip-types server/hayalai/openCodeOperatorQueue.mjs inspect /absolute/operator-config.json TASK_UUID
node --experimental-strip-types server/hayalai/openCodeOperatorQueue.mjs run /absolute/operator-config.json TASK_UUID REVIEWED_TASK_SHA256
```

- Liste 25 kayıt ile başlar, en fazla 100 kaydı sayfalar, `nextCursor` varsa sonraki komutta yapılandırma yolundan sonra eklenebilir. Görev metni listede yoktur. UUID, proje/model, kip, SHA-256 ve durumu gösterir. Bozuk veya tutarsız kayıt `blocked` olarak işaretlenir; bu yerel liste etiketi, mobil worker protokolünde yeni bir durum değildir.
- `inspect` görevin tam içeriğini **yalnız yerel terminalde** gösterir. Bu bir onay değildir. Operatör içeriği kontrol edip güvenli alanda işleneceğini, model ücretini ve işleme iznini doğrulamalıdır. İncelenen görev SHA-256'sını `run` komutunda ayrıca belirtir.
- `run`, staging klasöründeki tam görev dosyasını tekrar okuyup kimlik ve hash doğrular, mevcut tek kullanımlık özel runner makbuzunu kullanır ve sonuçta diskteki makbuzu tekrar okur. Değişen görev, yasaklı proje/model, farklı/bozuk makbuz, sembolik bağlantı veya makbuzu kayıp ama çıktısı mevcut şüpheli kayıt çalıştırılmaz. Bekleyen/başlatılmış durumlar yalnız okuma anının görüntüsüdür; eşzamanlı çalıştırma özel makbuz ile reddedilir.
- `unknown` veya `started` kayıtların çıktısı belirsizdir. Bunları silip yeniden çalıştırmayın; operatör önce gerçek süreç ve harcama durumunu bağımsız incelemelidir. Bu sürüm iptal işlemi, uzak süreç durdurma, otomatik yeniden deneme veya kayıt silme sunmaz. İptal için worker ile birlikte atomik protokol ve gerçek süreç kontrolü gerekir.
- Terminal makbuzunu gördükten sonra, mevcut ayrı sonuç yayınlama aracı ile yalnız operatörün inceleyip onayladığı kısa özeti paylaşabilirsiniz. Ham çıktı ve kaynak farkları HTTP yoluyla paylaşılmaz.

Bu geliştirme yerel kaynak ve fixture testleriyle doğrulanmıştır. Üretim worker, gerçek OpenCode/model çağrısı, uzak dağıtım veya Android APK doğrulaması yapılmamıştır.
