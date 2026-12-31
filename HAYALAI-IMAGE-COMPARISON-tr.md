# HayalAI — Yerel görsel karşılaştırma

Görsel panosunun genel görünümünde ve tek görsel menüsünde **Görselleri karşılaştır**
seçeneği, en az iki çözümlenmiş yerel raster görsel varsa görünür. Pano içindeki
üretilmiş ve içe aktarılmış görsellerden ikisini seçin. Üçüncü seçim eklenmez;
seçimleri kaldırarak başka ikili seçebilirsiniz. Sıralama seçim sırasıdır.
Karşılaştırma ekranı iki görseli A/B olarak, kırpmadan gösterir. Yerlerini değiştirmek,
yan yana veya yeterli genişlikte alt alta düzen seçmek mümkündür. Dar alanda
otomatik alt alta yerleşir. Gerçek dosya boyutu ve MIME türü ile çözümlenen
görüntü boyutları gösterilir. Dosya bulunamazsa veya görüntü çözümlemesi başarısız
olursa kullanıcıya hata ve yeniden deneme seçeneği görünür.

Karşılaştırma salt okunur; paylaşım, üretim, ücretli API veya harici sağlayıcı
çağrısı yapmaz. SVG, harici URL ve diğer yönetilmeyen içerik türleri dahil değildir.
Mevcut görsel paylaşımı ve üretimi değiştirilmemiştir.

Doğrulama: `node --experimental-strip-types --test hayalai-tests/*.test.mjs`.
React Native seçim testi ayrıca eklendi; gerçek cihaz/Android SDK derlemesi
bağımlılıklar olmadan doğrulanmadı.
