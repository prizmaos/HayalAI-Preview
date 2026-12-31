# HayalAI bağımsız Android önizleme derlemesi

Bu yol yalnız test amaçlı, **internete veya Metro sunucusuna bağımlı olmadan uygulama JS paketini içinde taşıyan APK** üretmeyi hedefler. Paket `com.hayal.ai.preview`, isim `HayalAI Preview`, ABI arm64-v8a. Canlı sağlayıcı bağlantısı için uygulamada kullanıcının kendi yapılandırması hâlâ gerekebilir. Üretim imzası, ücretli model, EAS projesi veya otomatik yayın kullanılmaz. Native derleme ve gerçek cihaz henüz doğrulanmadı; aşağıdaki otomasyon çalışıp bütün kapılar geçilmeden bir APK olduğunu varsaymayın.

## GitHub Actions — bağımsız, elle başlatılan iş

1. Tam kaynak şu anda özel GitHub deposunda bulunuyor; kendi temiz kopyanla veya aynı depodaki manuel iş ile ilerle.
2. Actions → **HayalAI independent Android preview** → **Run workflow** seç. `confirm_preview` kutusunu yalnız GitHub Actions dakika/kota kullanımını kabul ediyorsan işaretle.
3. İş, kaynak çevrimdışı testleri, sabit SDK kurulumu, kilitli bağımlılık kurulumu, Expo yapılandırma denetimi, bağımsız native derleme, imza/paket/ABI ve gömülü JS doğrulamasını yürütür. Bir kapı başarısızsa APK artifact yayımlanmaz.
4. Başarılı işin artifact bölümünde `HayalAI-preview-arm64-<run_id>-attempt-<attempt>` oluşur; içinde sadece APK, SHA-256 ve derleme raporu vardır. Artifact 7 gün saklanır; GitHub Release, Play Store veya EAS yayını yoktur.

Upstream Cherry Studio'ya ait 10 orijinal Actions dosyası baytları değişmeden `.github/upstream-workflows/` altında saklandı. Eski yollar güvenli manuel, koşulsuz çalışmayan (false koşulu) küçük stub dosyalarla değiştirildi; böylece tam kaynak veya kümülatif overlay uygulansa dahi eski etiketli yayın, OTA, gece çalışması, PR otomasyonu ve upstream self-hosted runner'ları tetiklenmez. Orijinal tanım ve lisanslar korunur. Tek çalışabilen iş yeni bağımsız önizlemedir.

## Yerel derleme (Linux, temiz kopya)

Önkoşullar:

| Bileşen | Sabit sürüm |
|---|---|
| Node | 24.19.0 |
| pnpm | 12.2.1 |
| Java | JDK 17 |
| Expo/RN | 58.0.22 / 0.88.1 (mevcut lockfile) |
| Android platform / build-tools | 37 / 37.0.0 |
| NDK / CMake | 27.1.12297006 / 3.22.1 |
| Oluşturulan Gradle wrapper | 9.4.1 |

Android komut satırı araçlarını resmî SDK'dan kur; yerel lisansları okuyup kabul etmek sana aittir. Örneğin SDK'nın kendi `sdkmanager` komutuyla:

```bash
sdkmanager --licenses
sdkmanager --install "platforms;android-37.0" "build-tools;37.0.0" "ndk;27.1.12297006" "cmake;3.22.1"
```

Kaynak ZIP'ini tamamen yeni, ayrı bir klasöre çıkar. `ANDROID_HOME` veya `ANDROID_SDK_ROOT` değişkenini gerçek SDK yoluna ayarla, sonra:

```bash
bash scripts/buildHayalAIPreview.sh
```

Bir kez `pnpm install --frozen-lockfile`, `PROFILE=preview` ile Expo prebuild ve `:app:assembleRelease -PreactNativeArchitectures=arm64-v8a` çalıştırılır. Var olan `android/`, `node_modules/` veya artifact dizini üzerine yazılmaz; yeniden denemede yeni temiz kopya kullan. Bu yöntem üretim veya upstream EAS kimlik bilgileri gerektirmez. `.env*` (örnek hariç) içeren kaynak kopyası reddedilir, bilinen upstream kimlik bilgileri/raporlama ortamı temizlenir; yine de ayrı ve gizli anahtar içermeyen ortam kullan.

APK oluşturulursa ZIP yapısı, Android paketi, minSdk 26/targetSdk 36, arm64 native kitaplıkları, gömülü `assets/index.android.bundle` ve apksigner ile gerçek imza doğrulanır. Her çalışmada **ayrı geçici test sertifikası** oluşturulur; imzalama anahtarı artifact'a konulmaz. Aynı cihazda farklı test sertifikalı yeni APK eskisinin üstüne kurulamayabilir. Önizleme silinmesi gerekiyorsa önce kullanıcı verilerini yedekle; üretim uygulamasını kaldırma. Bu yöntem üretim APK veya mevcut kullanıcılara sorunsuz güncelleme değildir.

```bash
cd dist/hayalai-preview
sha256sum -c SHA256SUMS
```

Cihazda kurulum/başlatma, gerçek hesap/sağlayıcı isteği ve ağ izinleri ayrıca test edilmelidir.

## Doğrulanan ve eksik kalan

- Kaynak düzeyinde manuel iş ve upstream devre dışı stub'larının YAML denetimi, CLI kabuk sözdizimi ve bağımsız preview kimlik/SDK/test imzası/gerçek paket sözleşmesi fixture testleri doğrulandı.
- Önizleme çalışma yolu, Expo'nun [CLI yapılandırma ve prebuild belgeleri](https://docs.expo.dev/more/expo-cli/) ile mevcut Expo 58/RN 0.88.1 kaynak sürümlerine göre hazırlanan sabit sürümleri kullanır.
- Tam SDK/NDK/pnpm 12.2.1 ve Node 24.19.0 burada mevcut olmadığı için gerçek native build yapılamadı; GitHub'a kaynak yüklemesi, workflow başlatılması, APK çıktısı, cihaz ve canlı API doğrulanmadı.

SDK Manager gerçek API 37 paketi `platforms;android-37.0` ve dizini `platforms/android-37.0` kullanıyor; android.jar doğrulanır. Sayısal compileSdk 37 değişmedi.

## Aşamalı tanılama (28 Aralık 2026)

İkinci manuel işte ve aynı işin tekrarında APK aşaması beklenmedik biçimde kesildi; GitHub işlem durumunu başarısız gösterdi, ancak adım hâlâ çalışıyor görünüyordu ve iş günlüğü depolaması 404 döndürdü. Bu iki eski işin kesin kök nedeni bilinmiyor; aşağıdaki yeni işte disk tükenmesi doğrudan doğrulandı. İlk SDK paket hatası giderilmiş, 168 önceki çevrimdışı test ve SDK kurulum adımı geçmişti. Aynı belirsiz işi tekrar tekrar başlatmak yerine artık beş ayrı adım var: başlangıç denetimi, kilitli pnpm bağımlılık kurulumu, Expo yapılandırma/prebuild ve test imza planı, native Gradle derlemesi, bağımsız APK doğrulaması.

Her tamamlanan/normal şekilde başarısız olan adım, bir sonraki adım başlamadan önce ayrı `HayalAI-checkpoint-<stage>-<run_id>-attempt-<attempt>` artifact'ında **yalnız** aşama adı, durum/çıkış kodu, UTC zaman, disk boş KiB, RAM toplam/boş KiB ve CPU sayısını kaydeder. Runner aniden tamamen kaybolursa etkin adımın bitiş artifact'ı oluşmayabilir, ancak önceki ayrı artifact'lar kalır. Ham işlem günlüğü, ortam değişkeni, Expo config, anahtar, bağımlılık ağacı yüklenmez. Her iş/deneme yeni özel geçici dizin ve sıralı başarı işaretleri kullanır; başarısız veya atlanmış bir aşamadan doğrudan APK doğrulanamaz. İmzalayan geçici sertifika Gradle öncesi ve APK doğrulaması sırasında tekrar karşılaştırılır.

GitHub'ın [standart özel Linux runner belgesi](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) 2 CPU, 8 GB RAM ve 14 GB SSD belirtir; gerçek ölçümler artifact'lardan okunur. Yerel temiz kopya denetimleri 3/1/4 GiB alt sınırlarını korur; GitHub aşamalı işinin daha yüksek, ölçüme dayalı sınırları aşağıda açıklanmıştır. Native aşamada en az 6 GiB toplam RAM gereklidir. Bunlar gerçek build'in yeterlilik garantisi değildir. Mevcut 4 GiB Gradle heap üst sınırı korunur, native aşama `--max-workers=1 --no-parallel` ile eşzamanlı Gradle iş yükü sınırlanır ([Gradle seçenekleri](https://docs.gradle.org/current/userguide/console.html)). SDK, ABI, Gradle sürümü, bağımlılık kilidi, bağımsız JS, paket ve gerçek sertifika doğrulaması değişmez. Daha büyük/ücretli runner otomatik seçilmez. Yerelde aynı tek komut geçerlidir; aşamalı mod yalnız GitHub Actions'ın temiz runner'ı içindir.

Yeni aşamalı akışın gerçek işi [52355435466](https://github.com/prizmaos/HayalAI/actions/runs/52355435466) SDK, bağımlılık kurulumu ve Expo prebuild aşamalarını başarıyla geçti. Kaynak disk başlangıçta yaklaşık 9,4 GiB, bağımlılıklardan sonra 4,4 GiB boştu. Native aşamada `react-native-worklets:configureCMakeRelWithDebInfo[arm64-v8a]` prefab AAR dönüşümleri `No space left on device` ile durdu. APK üretilmedi.

Bu kanıta göre manuel workflow'un SDK kurulumundan önce çalışan disk hazırlığı eklendi. Yalnız GitHub'ın geçici hosted Linux imajı, runner kullanıcısı, beklenen checkout ve gerçek SDK dizini doğrulandıktan sonra sabit izin listesindeki kullanılmayan imaj araçları kaldırılabilir (Dotnet, GHC, CodeQL, Boost, emülatör/sistem imajları, sabitlenmemiş sayısal NDK sürümleri ve PowerShell). Hiçbir proje verisi, Node/pnpm/Java, sabit NDK 27.1.12297006, CMake, platform/build-tools, Gradle ya da anahtar kaldırılmaz. Yönlendirilmiş veya farklı dosya sistemi üzerindeki yollar reddedilir. Yerel kullanıcı veya self-hosted runner bu temizlemeyi yapamaz. Alan 28 GiB hedefine ulaştığında sonraki isteğe bağlı silmeler atlanır; 23 GiB elde edilmezse SDK kurulumuna geçilmez. SDK sonrası prepare ve install için en az 20 GiB, prebuild ve assemble için en az 14 GiB boş alan ölçülerek doğrulanır. Bunlar daha uzun native derleme için temkinli alt sınırlar olup yeterlilik garantisi değildir. Yeni işin gerçek APK doğrulaması henüz bekleniyor; başarılı artifact yalnız doğrulama tamamlandığında üretilir.

### İki bağımsız Android derleme aşaması

İki uzun GitHub hosted runner denemesinde Metro çıktısı yazıldıktan hemen sonra
runner kapatma sinyali görüldü; disk ve RAM sınırları aşılmamıştı. Tam işlemi
körlemesine tekrar başlatmak yerine aynı manuel iş akışında iki kısa iş
kullanılır. İlk iş sadece sabitlenmiş React Native 0.88.1
`:app:createBundleReleaseJsAndAssets` görevini tamamlar. Gerçek Gradle görev
çıktıları, Hermes/production ve bundle adı kontrol edilir. Yalnız tamamlanmış
Hermes bytecode ile Android kaynak dosyaları, aynı commit/run/attempt ve
lockfile özetiyle eşlenen, boyut ve her dosya SHA-256 denetimli özel artefakt
olarak saklanır; sourcemap, Gradle cache, generated proje, ortam dosyası veya
keystore aktarılmaz. İkinci iş temiz checkout ve bağımlılık kurulumundan
sonra yalnız tam doğrulanan girdileri geri yükler ve sadece bu görevi
atlayarak native derlemeyi yapar. APK içinde bulunan gerçek bundle özeti
aktarılmış bytecode ile karşılaştırılır. Mevcut paket/ABI/imza denetimleri
korunur. Yanlış attempt veya bozuk manifestte işlem durur; başarısız iş
tek başına yeniden yürütülmez, yeni manuel çalışma gerekir.

Bu değişiklik henüz Android yerel derleme başarısı değildir; özel CI sonucu
ve cihaz kabulü ayrıca doğrulanacaktır.

Gradle bileşik derleme: React Native/Expo eklenti alt derlemelerinde uygulama kontrolü çalıştırılmaz; ana Android derlemesindeki :app, Hermes ve çıktı dizini kontrolleri zorunlu kalır.

İzole paketleme adımı: Metro çıktı ve kaynak haritası oluşturduktan sonra Node varsayılan yaklaşık 2 GiB V8 sınırında durdu. Bu adımda 4 GiB Node ve 2 GiB Gradle JVM sınırı, ölçülen RAM alt sınırı ve gerçek V8 sınır denetimi uygulanır. Native derlemenin 4 GiB Gradle sınırı değişmez; Hermes çıktı, imza, ABI ve APK doğrulamaları korunur.

Native iş 52430478658, tamamlanmış Hermes paketini doğrulayarak geri yükledi ve native derlemeyi :app:mapReleaseSourceSetPaths görevine kadar sürdürdü. AGP, görev grafiğinden -x ile çıkarılan RN üreticisinin çıktı Provider'ını hesaplayamadı. Üretici artık görev grafiğinde kalır; yalnız doğrulanmış aynı-iş bytecode SHA-256 değeri yürütme anında yeniden doğrulanınca Gradle onlyIf ile eylemleri atlanır. Son APK içindeki bytecode ve imza denetimleri değişmedi. Native doğrulama bekleniyor.
