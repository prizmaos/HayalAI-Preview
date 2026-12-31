# HayalAI 0.7 development source snapshot
Upstream: Cherry Studio Mobile v0.7.3, commit 6b08e58bf9c4910947bf376f9d42317efae43713. AGPL-3.0 and original third-party notices retained. Independent app ID com.hayal.ai. Not a signed APK or released build.
## Overlay order and SHA-256
- 0.1 branding, key storage, free-first policy: e034bb291894b145c69e068c504a2b99af378832ea7dea76a586d0e058398730
- 0.2 task quota router: da10c104bb6cb6b886eaa16509de5741c0dfb4365040cd9a8a0cef9ef5a2e6ec
- 0.3 native text quota continuation: 6f18cbb622718672e3733a2a85ebaf531695a2ebcf796d7cb0dcfb30119d2afd
- 0.4 Runway async adapter: e4bb2ed45509943a32112218c9ea845988a1e48f3b0d1e727862fdc7ed22d1b2
- 0.5 native video studio: 1944f4b7421edbd8c36a65ab0ec979c4a54bf205af3303f201e157bbb2621509
- 0.6 quota routing diagnostics: 11a1af1389897bf3e10391843ce9e70980c1e21507c4e3fe492f99e9d4a01cc6
39 isolated Node tests passed. No live requests, credentials, transactions, account changes, releases or remote deployment performed.
## Build readiness
Pinned upstream package manager pnpm 12.2.1, Node 24.x; Expo ~58.0.22, React Native 0.88.1. Android compile SDK 37, build-tools 37.0.0, target 36, min 26. Use the official Android SDK/JDK/NDK toolchain required by Expo prebuild/Gradle, pnpm frozen lockfile, validate native dependency graph and run full typecheck/tests before signing. Development environment currently Node 24.24.0 and pnpm 11.25.0; neither full node_modules nor Android SDK 37/NDK verified available. Do not switch package manager or downgrade pinned native versions silently.
To verify isolated tests: node --test hayalai-tests/*.test.mjs.
Release signer managed separately; do not put release keys into source or archive. Existing HayalKontrol is a different application. No claim of installability, device UI or actual video generation until full build and device verification.

## Integrated development batch (not a release)
45 isolated Node tests passed. Private-task provider boundary, conservative quota detection, checkpoint schema checks, video confirmation lease, byte-accurate file reuse. No actual cross-provider video routing, endpoint call, paid request, signing, or full native build. Pending: second verified video provider with separate explicit approval; actual device integration and API verification; end-to-end code agent and authorized server tools; full frozen native dependencies and release.

## Entegre ikinci video sunucu adaptörü
50 çevrimdışı test başarılı. Fal Kling 2.6 Pro sunucu taşıma/controller, ayrı ücretli onay ve tek gönderim, kabul edilmiş işte sabit URL poll, ayrı hesap doğrulamalı MP4 indirme. Mobil arayüz etkinleştirilmedi; yetkilendirilmiş gerçek proxy, kalıcı atomik store, fiyat/hesap ve cihaz testi gerekli. Yeni APK yok.

### Entegre batch 3 (kaynak)
Fal server-only proxy route sözleşmesi: kimlik doğrulama, sunucu türetilmiş hesap, rate-limit ve tek kullanımlık ayrı ücret onayı enjeksiyonu; sınırlı JSON, yalnız beklenen alanlar, opak durum, hesaba bağlı poll/download. 56 offline test; canlı proxy, mobil bağlantı, API/ücret veya APK doğrulanmadı.

### Entegre batch 4 (kaynak)
66 çevrimdışı test başarılı. Sunucuya özel tek-host SQLite kalıcı görev, onay tüketimi ve hesap/işlem limitleri, süreç yeniden başlatma ve eşzamanlı iş kilidi, kimlik/durum geçişi koruması, mock proxy gönderim/poll/MP4 akışı. Çökme kilidi otomatik açılmaz. Gerçek oturum/ödeme bütçesi doğrulaması, operatör uzlaştırma, mobil entegrasyon, dağıtım ve birleşik APK henüz yok. Model kataloğu korunur, canlı çağrı veya harcama yapılmadı.

### Entegre batch 5 (kaynak)
70 çevrimdışı test başarılı. Hesaba bağlı kalıcı video iş geçmişi, imleçli sayfalama ve ayrı işlem limiti; yeniden başlatma sonrası mevcut iş bilgisi, sağlayıcı çağrısı ve hassas iş bağlantıları olmadan. Canlı proxy, mobil entegrasyon ve APK doğrulanmadı.

### Entegre batch 6 (kaynak)
73 çevrimdışı test başarılı. Kota kanıtı tamamı incelenemiyorsa, çelişkili veya belirsiz kabul/güvenlik bilgisi varsa otomatik sağlayıcı geçişi yapılmaz. Görev kontrol noktası yalnız izinli model alanları, sabit gerekçe kodları ve görevden türetilmiş gönderim anahtarını kabul eder; fazladan model verisi ve ham gerekçe saklanmaz. Mevcut sağlayıcı kataloğu korunur. Canlı çağrı, ücret, mobil dağıtım veya APK testi yok.

### Entegre batch 7 — Kod Stüdyosu (yerel)
Ayarlar içinden çalışan ayrı native kod farkı inceleme ekranı: standart Git metin patch'i yapıştırıp dosya/blok/satır sayıları, yeni/silinen/değişen dosyalar ve geçersiz yol/biçim denetimi; en fazla 200.000 karakter, 100 dosya. Belirgin hassas yollar/kimlik bilgisinde dışa aktarım engellenir. İncelenen tam metin yalnız açık onaydan sonra mevcut OS file-share akışıyla .patch olarak paylaşılır; sayfadan çıkınca geçici taslak temizlenir. Kod çalıştırmaz, dosya/depoya yazmaz, sağlayıcıya veri göndermez, tam gizli bilgi denetimi iddia edilmez. 78 çevrimdışı test başarılı (4 yeni red-green parser, 1 native kaynak giriş denetimi). Gerçek native ekran/cihaz/Android derlemesi doğrulanmadı.

### Entegre batch 8 — Kod Stüdyosu yerel değişiklik simülasyonu
Farkı inceledikten sonra seçilen tek dosyanın orijinal, LF satır sonlu metnini yapıştırıp beklenen yeni metni yerel olarak önizleme. Eski metin, bağlam, ekleme/silme konumları, yeni blok konumu ve son satır sonu birebir doğrulanır; uyumsuzlukta tahmin veya otomatik düzeltme yapılmaz. Yeni dosya için boş metin, silme için dosyanın tamamının eşleşmesi gerekir. 200.000 karakter / 8.000 satır sınırı; 40 satırlık numaralı sonuç sayfaları, uzun satırda açık kısaltma uyarısı. Orijinal ve sonuç seçili dosya, fark veya ekran değişince temizlenir. Yeni simülasyon kontrolleri 14 dilde yerelleştirildi. Sonuç önizlemedir; dosyanın gerçekte var olduğunu doğrulamaz, yamayı uygulamaz, komut çalıştırmaz, depoya yazmaz, sağlayıcıya/başka uygulamaya göndermez; eski açık onaylı .patch paylaşımı değişmedi. 84 çevrimdışı Node testi (5 davranış, 1 kaynak entegrasyon testi yeni). Native ekran, tam derleme ve cihaz testleri yapılmadı.

### Entegre batch 9 — Kod Stüdyosu gerçek dosya seçimi
Cihazın tek dosya seçicisinden .patch veya orijinal metin seçilerek, yalnız salt-okunur dosya tanıtıcısı ve kontrollü parçalarla (800.000 bayt + bir bayt taşma kontrolü, 200.000 UTF-16 karakter) belleğe okunur. Bilinen büyük dosya açılmaz; eksik veya yanlış boyut, ikili denetim karakterleri, geçersiz UTF-8 ve iptal eski içeriği değiştirmez. UTF-8 BOM ve satır sonları içe alımda değiştirilmez; seçili farkın ve LF orijinalin geçerliliği önceki gerçek inceleme/simülasyon işlevlerince kontrol edilir. İşlem yalnız mevcut ekran, taslak revizyonu ve dosya seçiminde geçerlidir; gecikmiş seçim sonradan ekrana veri yükleyemez. OS sağlayıcısı dosyayı salt okunur açamazsa yerel dosya veya yapıştırma alternatifi sunulur; otomatik önbellek kopyası, silme, kalıcı saklama veya gönderme yapılmaz. Uzun yapıştırma sessizce geçerli kısa yama olarak kabul edilmez. 14 dilde 4 yeni etiket. 89 çevrimdışı Node testi (4 yeni davranış ve 1 kaynak entegrasyon). Gerçek native dosya sağlayıcısı cihazda test edilmedi; Android SDK/NDK ve tam bağımlılıklar halen bulunmadı. Pinned pnpm 12.2.1 yerine yerel 11.25.0 var; soğuk kurulum tekrar denenmedi. [Expo SDK 58 dosya API](https://docs.expo.dev/versions/v58.0.0/sdk/filesystem/) ve [belge seçici](https://docs.expo.dev/versions/latest/sdk/document-picker/) referansları; cihaz sağlayıcıları arasında okuma izni farklılıkları olabilir.

### Entegre batch 10 — Video Stüdyosu kayıtlı medya ve iş yönetimi
Kayıtlı Runway MP4'leri cihazın sistem görüntüleyicisi/oynatma uygulamasına açık kullanıcı eylemiyle aktarılır (Expo SDK 58 File.preview; Android ACTION_VIEW, iOS Quick Look). Yeni üretim isteği yok; uygulama içi video dekoderi iddia edilmez. Önizleme ve mevcut paylaşım, taze aynı iş/hesap/sağlayıcı kimliği, kesin UUID'ye ait local: dosya adı, 32 MiB sınırı, salt okunur ilk 16 bayttaki ftyp kutusu ve boyut sürekliliği kontrolünden geçer; bu tam MP4 doğrulaması veya codec testi değildir. Geçmişte hesap (tümü/mevcut), durum (tümü/devam/hazır/kontrol) filtreleri, gerçek sayaçlar, 8 kayıtlık sayfalar eklendi; önceki hesap işleri silinmez. Taslak anahtar/metin ve bekleyen ücret onayı ekran odağı kaybında temizlenir, eski onayla yeni istek başlatılamaz. Native MP4 kaydında geçmiş SDK asenkron write/move çağrıları artık beklenir, staging ve sonuç baytları birebir doğrulanır, mevcut farklı dosya silinmez/üzerine yazılmaz. 95 çevrimdışı test (5 yeni davranış ve 1 native kaynak entegrasyon testi), 13 etiket 14 dilde. Kaynak/önizleme/oynatıcı, native cihaz ve Android derlemesi henüz doğrulanmadı; canlı API, ücretli iş veya sunucu işlemi yapılmadı. Kaynak: [Expo SDK 58 File preview, write/move](https://docs.expo.dev/versions/v58.0.0/sdk/filesystem/).

### Entegre batch 11 — OpenCode köprüsü
103 çevrimdışı test başarılı. Native Kod Stüdyosu görev dosyası dışa aktarımı, 14 dil; izole hosta yönelik CLI adaptörü kesin görev SHA-256 onayı, izinli proje/model ve tekrar çalıştırma engeli ile. Canlı OpenCode binary/model, uzak işçi bağlantısı, mobil dağıtım ve APK doğrulanmadı.

### Entegre batch 12 — OpenCode görev protokolü
Native kullanıcı onaylı HTTPS görev hazırlama, hash ve kimlik doğrulama, durum sorgulama; loopback-only sunucu kalıcı görev hazırlama + kesin sonuç okuma. 110 çevrimdışı test (client/gateway uçtan uca handler dahil). Gerçek OpenCode 2.6.7 CLI sürüm/yardım doğrulandı. Model çağrısı, sunucu dağıtımı, Android APK ve cihaz testi yapılmadı.

### Entegre batch 13 — kalıcı OpenCode görev geçmişi
Hesap/host kapsamına bağlı cihaz metadata geçmişi; doğrulanmış kayıt öncelikli POST, kesin kimlik/hash, geriye gitmeyen durum geçişleri, belirsiz gönderimlerin GET üzerinden uzlaştırılması, 8'li sayfa, 14 dil. 116 çevrimdışı test. Canlı worker/API, native SDK derlemesi ve APK doğrulanmadı.

### Entegre batch 14 — ayrı operatör onaylı görev sonucu
Yalnız aynı staged görev ve terminal makbuzla eşleşen, iki SHA-256 değerine bağlanmış değişmez özet paylaşımı; bearer korumalı GET, istemci tarafı makbuz/özet SHA doğrulaması, 14 dil, ekran/işçi/iş kimliği değişiminde temizleme. Ham çıktı, kod yürütme, otomatik model veya yayın yok. 121 çevrimdışı test (4 davranış + 1 kaynak guard) başarılı. APK ve canlı worker doğrulanmadı.

### Entegre batch 15 — bağımsız önizleme Android derleme hazırlığı
Yalnız elle başlatılan GitHub Actions Ubuntu işi ve tek temiz kurulumlu yerel önizleme betiği hazırlandı. Sabit Node/pnpm/JDK/SDK/NDK/CMake/Gradle, Expo preview paket kimliği, geçici test sertifikası, APK imza/ABI/gömülü JS ve SHA-256 artifact kapıları. On upstream otomasyon orijinali aynen saklandı; eski yollar çalışma tetiklemeyen manuel no-op stub'lar. 125 çevrimdışı test (4 yeni derleme sözleşmesi), 11 workflow YAML, Bash sözdizimi başarılı. Mevcut ortamda sabit SDK ve araçlar eksik olduğundan native build, gerçek APK, cihaz, canlı servis veya dış yayın doğrulanmadı.

### Batch15 birleşik — preview build + fallback güvenliği
B14 üzerine iki bağımsız değişiklik kümesi exact SHA ile birleşti; 132 çevrimdışı test başarılı. Uzak işçi/model çağrısı, gerçek APK ve cihaz testi yapılmadı. Android preview build yalnız manuel, üretim yayınları devre dışı; fallback ayrı süreli ve anahtar/hesap/model bazlı.

### Batch16 — fal/Kling mevcut iş kütüphanesi ve model güvenliği v2
B15 delivery + independently checked v2 model delta + exact video delta combined. 139 offline tests pass, read-only authorized worker history/status/result and explicit verified local MP4, no submit/payment. Native SDK and live server/device not validated.

### Batch17 — bağımsız yerel operatör kuyruğu
B16 üzerine 3 yeni dosyalık hash doğrulanmış delta. 147 çevrimdışı test; yerel liste/inceleme/onaylı çalıştırma, eksiksiz kimlik ve durum kontrolleri, yalnız yetkili operatör. HTTP üzerinden çalıştırma veya iptal yok. Canlı servis ve APK testleri açık.

### Batch18 — uzak görev kuyruğu ve görsel arşiv araması
B17 üzerine iki bağımsız delta, 30 ayrı dosyada doğrulanmış SHA-256 ile birleştirildi. 14 dilin her birine yalnız çakışmayan yeni çeviriler eklendi. OpenCode yetkili, salt okunur uzak görev kuyruğu, kesin kimlik ve durum uzlaştırması; görsel arşivde pano başlığı/komut araması, Türkçe uyumlu ve sayfalı sorgu. 157 çevrimdışı test başarıyla çalıştı. Canlı model veya ücretli çağrı, gerçek APK ve cihaz doğrulaması yapılmadı.

### Batch19 — yerel görsel karşılaştırma ve bekleyen görev reddi
B18 üzerine iki bağımsız delta, 29 farklı dosyada doğrulanmış SHA-256 ile birleşti. 14 dilde yalnız çakışmayan yeni çeviriler eklendi. Yerel A/B görsel karşılaştırma, yer değiştirme, iki düzen, gerçek dosya ve çözünürlük bilgisi. Bekleyen OpenCode görevlerinde yalnız yerel operatörün kesin SHA ile kalıcı reddetmesi; çalıştırılmış görevlerde iptal veya HTTP mutasyonu yok. 166 çevrimdışı test başarılı. Canlı model, ücretli çağrı, Android APK ve cihaz doğrulaması yapılmadı.

### Batch19 — SDK 37 APK imza denetimi
Gerçek APK imza raporundaki SDK 36 ve 37 biçimleri destekleniyor; yalnız tek ve beklenen geçici test sertifikası kabul edilir. Kaynak sözleşmesiyle 167 çevrimdışı test geçti; native derleme henüz doğrulanmadı.
