# HayalAI OpenCode kodlama köprüsü — Batch 11
OpenCode V2'nin resmî `opencode run --standalone --format json --model ... --agent ...` komutuna yönelen gerçek yerel çalıştırıcı eklendi. Mobil Kod Stüdyosu görev kartı proje kimliğini, model kimliğini, inceleme/kod düzenleme kipini ve talimatı doğrular; yalnız açık onayla görev JSON dosyası paylaşır. Uygulama henüz OpenCode sunucusuna bağlanmaz; otomatik model geçişi, uzak iş başlatma ve sonuç senkronizasyonu bu sürümde etkin değildir.

## Güvenli çalışma sınırı
- Kullanıcının açıkça yetkilendirdiği bağımsız, atılabilir kaynak kopyasını kullan. Üretim sunucusunda çalıştırma. OpenCode model sağlayıcısı için ayrı hesap, kota/bütçe ve kontrollü ağ erişimi kullan. Uygulama kotaları tek gerçek ortak kota oluşturmaz.
- OpenCode V2'yi resmi dağıtımdan kur ve sürümünü doğrula. Ayrı ayrıcalıksız işletim sistemi hesabı/sandbox kullan; sadece seçilen kaynak kopyasını bağla, kişisel dosyaları, SSH anahtarlarını ve canlı sunucuların kimlik bilgilerini bağlama. Proje içi plugin, MCP, hook ve AGENTS.md talimatlarını çalıştırmadan incele. OpenCode izin ayarları tek başına işletim sistemi sandbox'ı değildir.
- Çalıştırıcı JSON içinde key/token veya çalıştırılabilir komut satırı seçenekleri kabul etmez; modeli ve projeyi yerel operatör izin listesiyle eşleştirir. Prompt tespitleri tüm gizli verileri bulamaz; dosyayı incele. Modelin gerçek fiyatı ve kota hesabı operatör tarafından onaylanır.
- İnceleme kipi `plan`, düzenleme kipi `build`; kendi güvenli OpenCode konfigürasyonunda shell, dış dizin, push, eklenti ve MCP izinlerini daralt. Çalıştırıcı `--auto` kullanmaz.
- Sonuç belirsizse veya süre dolarsa otomatik tekrar/başka model ile ikinci iş oluşturmaz. İşin başladığına dair yerel marker saklanır. Operatör önce işi, OpenCode oturumunu ve kaynak farkını uzlaştırır. Bir CLI çıkış kodu 0, görevin tüm gereksinimlerinin doğru yapıldığı anlamına gelmez.

## Operatör kullanımı (geliştirme ortamı)
Mobil görev paylaşımından alınan JSON'u izole hosta aktar. Host config örneği (değerler yerel kurulumda belirlenir):
```json
{"workspaceRoot":"/srv/hayalai-sandbox/projects","stateDir":"/srv/hayalai-sandbox/receipts","binary":"/usr/local/bin/opencode","models":["provider/model"],"projects":["hayalos"],"timeoutMs":300000}
```
Her proje, workspaceRoot altında aynı isimli gerçek, symlink olmayan dizin olmalıdır. stateDir proje dışında, erişimi kısıtlanmış bir dizindir.
```sh
node --experimental-strip-types server/hayalai/openCodeRunner.mjs inspect task.json
node --experimental-strip-types server/hayalai/openCodeRunner.mjs run task.json local-config.json SHA256_FROM_INSPECT
```
İlk komut görev içeriğini ve parmak izini gösterir. İçerik, model, proje ve olası maliyet açıkça onaylanınca ikinci komut devreye girer. Çıktı `<iş-id>.jsonl`, işlem sonucu `<iş-id>.json`; yerel ve özel kalmalıdır. Git farkı daha sonra mevcut Kod Stüdyosu'na seçilebilir; otomatik uygulanmaz veya yayınlanmaz.

## Geliştirme sırası
1. Bu sürüm: görev hazırlama, açık paylaşım, operatör tarafında gerçek CLI adaptörü, doğrulanmış tek çalıştırma kaydı.
2. Sırada: izole işçi servisi, mevcut hesap tabanlı autentikasyon, uygulamadan gerçek görev gönderme/durdurma ve durum okuma, güvenli GitHub checkout, kullanıcı kaynak farkı onayı, seçili test/build işlemleri, kapsam ve bütçeye göre model geçişi, durumu kalıcı saklama.
3. Android SDK ile birleşik derleme, cihaz ve canlı OpenCode uçtan uca kabulü. Şu aşamada canlı sağlayıcı/model isteği veya üretim sunucusu değişikliği yapılmadı.

Resmî kaynaklar: https://opencode.ai/docs/cli/commands/ ve https://opencode.ai/docs/permissions/

## Batch 12: HTTPS görev gönderme ve durum okuma
Kod Stüdyosu artık kullanıcının belirlediği HTTPS işçi adresine ve ayrı erişim token'ına açık onayla görev gönderebilir. Token yalnız ekrandaki geçici bellekte tutulur; ekrandan çıkarken silinir. İstemci, kesin görev içeriğinin SHA-256 değerini ve dönen iş kimliğini denetler, belirsizlikte ikinci POST göndermeden mevcut ID ile durum kontrolü ister. Tek sahipli, loopback-only gateway görevleri `pending_approval` olarak sıraya alır ve operatör çalıştırıcısının kesin kimlikli durumunu okur. Gateway kendisi OpenCode çalıştırmaz; ayrı operatör onayı gerekir. Ayrı yetkisiz kullanıcı hesapları için ortak token kullanılmamalıdır.

Gateway yapılandırması: `incomingDir`, `stateDir` (birbirinden ayrı özel dizinler), `projects`, `models`, `port` (varsayılan 8789). Dışa açmadan önce güvenli TLS reverse proxy ve ağ kısıtlaması gerekir; yerel dinleyiciyi 0.0.0.0'a bağlamayın. Token'ı host ortamına `HAYALAI_CODE_GATEWAY_TOKEN` olarak yüksek entropili gizli değerle verin. Gateway'i bağımsız, root olmayan kullanıcı ile başlatın. Kök klasör altında live server veya anahtar bulunmamalı. Bu sürüm tek sahip içindir.

```sh
node --experimental-strip-types server/hayalai/openCodeGateway.mjs private-gateway-config.json
```

Görev dosyaları incomingDir altında ID.json ile oluşur, mevcut CLI çalıştırıcısının inspect/run adımına aktarılır. Çalıştırıcı stateDir'i gateway ile aynı kullanır. Durumları uygulamadan tekrar okuyabilirsiniz. Gerçek HTTPS dağıtımı, Android ağ izinleri/redirect davranışı ve operatör hesabının maliyet sınırları uçtan uca test edilmeden canlıya geçmeyin.

OpenCode resmî NPM Linux x64 2.6.7 paketi SHA-512 bütünlüğü doğrulandı ve izole geçici HOME'da `--version` ve `run --help` başarıyla çalıştı. Gerçek CLI'nin `--standalone`, `--format`, `--model`, `--agent` seçenekleri doğrulandı. Gerçek model çağrısı yapılmadı. 110 çevrimdışı test başarılı (mobil protokol → staging gateway → durum okuma gerçek handler dahil).

## Batch 13: görev geçmişi ve belirsiz gönderimlerin uzlaştırılması
Uygulama bir POST yapmadan önce görev kimliğini ve SHA-256 parmak izini mevcut host/token kapsamına bağlı yerel geçmişe yazıp okur. POST sonucu belirsizse `unconfirmed` kalır; yeniden açılışta aynı host ve token ile Geçmişi yükle → kayıt seç → Durumu kontrol et. Durum sorgusu yalnız GET yapar. Geçmiş hiçbir ham görev metni, kod, token veya iş çıktısı içermez. Cihazdaki metadata kasada şifreli veri olarak sunulmaz. Token rotasyonu yeni kapsam açar; eski host/token geçmişi otomatik karışmaz. Terminal iş durumu geri alınmaz; çelişen kimlik, hash ve geçiş reddedilir. En fazla 128 kayıt/kapsam tutulur; sınırda kayıt kaybı yerine yeni gönderim durur. Görev seçiminden çıkmak silme/iptal değildir, yeni bağımsız işe geçişten önce belirsiz kayıt korunur. Fiziksel cihaz testi ve gerçek uzlaştırma halen eksik. 116 çevrimdışı test başarılı.

## Batch 14: operatörün ayrı onayladığı görev sonucunu görüntüleme
İşçi ham JSONL çıktısını otomatik olarak telefona göndermez. Operatör, görev ve terminal sonucu yerelde denetler, paylaşılabilir bir metin özeti hazırlar (en çok 4.000 karakter, özel veri/kimlik bilgisi/kod içermemeli). Sınırlı desen denetimi tüm hassas verileri tespit edemez; özeti ayrıca elle incelemek zorunludur. Ayrı araçla önce tam özeti ve iki SHA-256 değerini gösterin:
```sh
node --experimental-strip-types server/hayalai/openCodeResult.mjs inspect /your/incoming/JOB_ID.json /your/reviewed-summary.txt
```
Tam ve değişmeyen görev ve özet için açık operatör onayı sonrası, gateway ile aynı ayrı özel dizin ve izinli proje/model yapılandırması kullanılarak:
```sh
node --experimental-strip-types server/hayalai/openCodeResult.mjs publish /your/incoming/JOB_ID.json /your/reviewed-summary.txt /your/private-gateway-config.json TASK_SHA256 SUMMARY_SHA256
```
Yalnız mevcut staged görev ve kesin `exited`/`failed` terminal makbuz eşleşirse, yayın dosyası bir defalık oluşturulur. Belirsiz veya çalışan iş, farklı görev/model/digest, yanlış dosya, symlink ve ikinci yayın reddedilir. Telefon: görevi seç → Durumu kontrol et → Onaylı özeti görüntüle. Gateway yalnız aynı bearer ile salt okunur GET üzerinden sonucu sunar; telefonda kimlik, terminal durum ve tam özete SHA-256 denetimi uygulanır. Özet düz seçilebilir metin olarak gösterilir; iş/hesap/ekran değişince temizlenir, yerel geçmişe eklenmez. Bu özet değişikliklerin, testlerin veya doğruluğun ispatı değildir. Ham çıktı, kaynak farkı, otomatik yürütme, canlı API veya üretim dağıtımı yoktur. 121 çevrimdışı test başarılı (4 protokol testi ve 1 native kaynak/yerelleştirme denetimi yeni). Fiziksel Android, SDK ve canlı worker kabulü bekleniyor.

## Batch26: incelenmiş Git farkının kesin yerel aktarımı
Mobil Kod Stüdyosu'nun mevcut .patch paylaşımı veya operatörün incelediği OpenCode farkı, yeni yerel Git handoff aracıyla ayrı bir temiz checkout üzerinde gerçek `git apply --check` ve kesin metin simülasyonundan geçirilebilir. Operatör patch SHA-256 ve HEAD için ayrı onay verdiğinde yalnız yerel çalışma ağacına uygular; commit/push/uzak işlem yoktur. [Ayrıntılı kullanım ve güvenlik sınırları](HAYALAI-CODE-PATCH-HANDOFF-tr.md).
