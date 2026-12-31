# HayalAI — Yerel görsel arşiv araması

Görseller ekranındaki arama alanı pano başlıklarını ve geçmiş görsel tariflerini
arama kapsamına alır. Dört kapak kaydı veya ilk sayfa ile sınırlı değildir.
Türkçe harfler (İ/ı, Ç, Ğ, Ö, Ş, Ü) ve ASCII büyük/küçük harfler eşleşir.
Örneğin «cicek» ile «ÇİÇEK» bulunabilir. Yüzde ve alt çizgi gerçek karakter
olarak aranır. 120 karakter sınırı vardır; temizleme düğmesi normal galeriye döner.

Arama sırasında eski sonuçlar gösterilmez. Sonuçlar tarih sırasıyla sayfalanır;
sayfalama imleci başka bir sorguya aktarılamaz. Pano seçimi veya paylaşımı sırasında
arama alanı kilitlenir; yalnızca mevcut sonuçlar seçilip paylaşılır.
Sadece yerel SQLite verileri okunur; yeni görsel üretimi, harici model isteği,
ücretli API kullanımı veya yedek sağlayıcıya aktarım yapılmaz. İnsan tarafından
görülen tarif mevcutsa gizli üretim talimatları aranmaz; eski kayıtlarda tarif
yoksa mevcut prompt kullanılır.

Doğrulama: `node --experimental-strip-types --test hayalai-tests/*.test.mjs`.
React Native ve Drizzle servis bütünleşme testleri de eklenmiştir; yerel Android
SDK/bağımlılıkları olmadan gerçek APK veya cihaz testi yapıldığı iddia edilmez.
