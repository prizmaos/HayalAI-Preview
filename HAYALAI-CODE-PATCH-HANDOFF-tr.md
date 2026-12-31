# Kod Stüdyosu — güvenli yerel Git yaması aktarımı (Batch26)

Android Kod Stüdyosu'nun mevcut **İncelenen .patch dosyasını paylaş** düğmesi yalnızca metni paylaşır; Android'de kod veya Git komutu çalıştırmaz. OpenCode görevinin operatörce incelenmiş Git farkı da aynı biçimde kullanılabilir. Yeni araç, bu dosyayı ayrı bir güvenilir Linux geliştirme kopyasında gerçekten kontrol eder ve ancak açık operatör onayıyla uygular.

## Kullanım

- Ayrı, atılabilir, root olmayan, **tam Git klonu** kullanın. Canlı sunucu/dosya, özel anahtarlar veya üretim kimlik bilgileri bağlanmamalı. İşlem sırasında OpenCode ve diğer yazıcıları durdurun. Bilerek kötü amaçlı oluşturulmuş Git metadata'sından korunmak için işletim sistemi sandbox'ı gerekir; bu araç sandbox değildir.
- Android'den alınan patch dosyasını checkout dışına yerleştirin. Patch içeriğini ayrı bir yerel metin görüntüleyicisinde inceleyin. Araç yalnız sınırlı metin farklarını, normal 100644 dosyaları ve UTF-8 LF biçimini kabul eder. Özel veri taraması yalnız belirgin örnekleri tespit eder; insan incelemesi şarttır.
- HayalAI kaynak deposunun kökünden (Node 24 ve /usr/bin/git bulunan Linux host):

```sh
node server/hayalai/codePatchHandoff.mjs inspect /srv/sandbox/project /srv/sandbox/reviewed.patch
```

Çıktı `status: checked`, kesin `head`, patch baytlarının `sha256` özeti ve dosya/satır istatistikleridir. Ham kod veya gizli bilgi çıktıya yazılmaz. Gerçek `git apply --check` öncesinde her dosyanın özgün metni ve hunk konumu, Kod Stüdyosu ile aynı kesin simülasyonla doğrulanır; otomatik fuzzy/offset onayı yoktur. Bu adım kaynak dosyalarını değiştirmez.

İncelediğiniz **aynı** dosya ve **aynı** HEAD için ayrı açık onaydan sonra:

```sh
node server/hayalai/codePatchHandoff.mjs apply /srv/sandbox/project /srv/sandbox/reviewed.patch PATCH_SHA256 HEAD_SHA
```

Araç temiz kaynak ağacını ve index'i tekrar denetler, bayt özetini ve HEAD'i yeniden eşleştirir, yalnız çalışma ağacına Git yamasını uygular. Son dosya baytlarını kesin simülasyonla karşılaştırır, HEAD ve index'in değişmediğini kontrol eder ve `status: applied` bildirir. Commit/push/uzak istek/model çağrısı/test veya derleme **yapmaz**. Bir hata olursa otomatik tekrar, rollback veya temizleme işlemi yapmaz; atılabilir checkout'u ve Git farkını inceleyin.

```sh
git -C /srv/sandbox/project status --short
git -C /srv/sandbox/project diff --stat
git -C /srv/sandbox/project diff
```

Yeni dosyalar untracked olabilir; onları ayrıca inceleyin. Uygulama, sonraki test/commit/PR kararının yerine geçmez. Taşıma, GitHub hesabı veya canlı sunucu yetkisi vermez.

## Kısıtlar

Temiz, untracked olmayan checkout zorunlu; stage edilmiş, gizli/skip-worktree index, submodule, linked worktree, symlink, hardlink, yürütülebilir dosya, hassas yol, ikili dosya, yeniden adlandırma ve izin değişimleri desteklenmez. Yoksa bile Git ignore desenine giren yeni dosya reddedilir. Git config yalnız sınırlı güvenilir yerel ayarlara izin verir; include/filter ve özel çalışma ağacı konfigürasyonları reddedilir. Kaynak veya patch dosyası 800.000 byte, patch ve simülasyon 200.000 karakter ve 8.000 satır, 100 dosya sınırındadır. Uç durumlar için doğru temiz klonda yeniden inceleme gerekir.

Doğrulama: geçici gerçek Git depolarıyla sekiz çevrimdışı regresyon (CLI dahil), gerçek kaynak düzenleme, ekleme/silme, eski HEAD/değişmiş patch, dirty/stage/skip-worktree, fuzzy offset, symlink/hassas metin, ignore ve config engeli sınandı. Canlı repo/ücretli sağlayıcı/Android cihazı üzerinde değişiklik yapılmadı.
