/**
 * Growtopia Trade Parser & Matcher
 * Didesain khusus untuk pasar trading Growtopia (seperti server Discord The Lost Nemo)
 */

const WL_PER_DL = 100;
const WL_PER_BGL = 10000;

function priceToWls(bgl = 0, dl = 0, wl = 0) {
  return (bgl * WL_PER_BGL) + (dl * WL_PER_DL) + wl;
}

function parseNum(str) {
  // Format ribuan (misal 4,500 atau 1.500) -> hapus pemisah, selain itu anggap desimal
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(str)) {
    return parseFloat(str.replace(/[.,]/g, ''));
  }
  return parseFloat(str.replace(',', '.'));
}

/**
 * Bersihkan format Discord (Custom Emojis & Markdown)
 */
function cleanDiscordMessage(raw) {
  if (!raw) return '';
  let text = raw;
  // Strip zero-width & invisible Unicode chars (Discord sering sisipkan ini)
  text = text.replace(/[\u200B\u200C\u200D\u200E\u200F\uFEFF\u00AD\u034F\u061C\u2060-\u2064\u2066-\u206F]/g, '');
  // Non-breaking space → spasi biasa
  text = text.replace(/\u00A0/g, ' ');
  // Handle static <:name:id> AND animated <a:name:id> emoji
  text = text.replace(/<a?:([a-zA-Z0-9_]+):\d+>/gi, (m, name) => {
    const n = name.toUpperCase();
    if (n === 'BGL' || n === 'BLUEGEM' || n === 'BLUE_GEM') return ' BGL ';
    if (n === 'DL' || n === 'DIAMOND' || n === 'DIAMONDLOCK' || n === 'DIAMOND_LOCK') return ' DL ';
    if (n === 'WL' || n === 'WORLDLOCK' || n === 'WORLD_LOCK') return ' WL ';
    return ' ';
  });
  text = text.replace(/[*_~`]/g, '');
  // Collapse multiple spaces
  text = text.replace(/  +/g, ' ');
  return text;
}

function isBuyLine(line) {
  return (
    /(?:^\s*b\s+|\bb[>:\/]\s*|\b(?:buy|buying|buys|wtb|want\s*(?:to\s*)?buy|beli|lf|looking\s*for|cari)\b)/i.test(line) ||
    /\b(?:sell\s+(?:to\s+)?me|who\s+sell(?:s|ing)?|anyone\s+sell(?:ing)?|any\s+sell(?:er|ing)?|if\s+(?:u|you)\s+sell(?:ing)?|dm\s+(?:if|to)\s+sell)\b/i.test(line)
  );
}

function isSellLine(line) {
  if (isBuyLine(line)) return false;
  return /(?:\bs[>:\/]\s*|\b(?:sell|selling|wts|jual|for\s*sale)\b)/i.test(line);
}

function escapeRegex(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Ekstrak nama world dari teks chat Growtopia (contoh: at LEOPARD, go DTJH, world MAGSTORE, etc.)
 */
function extractWorld(text) {
  if (!text) return 'DM Penjual';
  const cleaned = cleanDiscordMessage(text).replace(/["”„“'’\[\]()<>]/g, ' ');

  const ignoreWords = new Set([
    'me', 'dm', 'pm', 'fast', 'now', 'here', 'cheap', 'fixed', 'each', 'pcs',
    'have', 'stock', 'stocks', 'and', 'the', 'you', 'your', 'my', 'our', 'this', 'that',
    'wl', 'dl', 'bgl', 'wls', 'dls', 'bgls', 'sell', 'buy', 'trade', 'seed', 'seeds',
    'item', 'items', 'nego', 'all', 'for', 'to', 'in', 'of', 'on', 'is', 'a', 'an',
    'discord', 'game', 'vend', 'vends', 'vending', 'price', 'prices', 'best', 'good'
  ]);

  const patterns = [
    /\b(?:at|go(?:\s+to)?|goto|world|w(?=\s*[:=])|drop(?:\s*world)?|remember|lokasi|visit|vend(?:\s+(?:at|in))?|di|ke)(?:\s+[:=]*\s*|\s*[:=]\s*)([a-zA-Z0-9]{2,20})\b/gi,
    /\bin(?:\s+[:=]*\s*|\s*[:=]\s*)([a-zA-Z0-9]{2,20})\b/gi
  ];

  for (const pattern of patterns) {
    for (const match of cleaned.matchAll(pattern)) {
      const candidate = match[1] && match[1].trim();
      if (
        candidate &&
        !ignoreWords.has(candidate.toLowerCase()) &&
        !/^\d+(?:wl|dl|bgl)?s?$/i.test(candidate)
      ) {
        return candidate.toUpperCase();
      }
    }
  }

  return 'DM Penjual';
}

/**
 * Ekstrak harga yang berada TEPAT DI SEKITAR nama item (bukan harga item lain)
 */
function extractItemSpecificPrice(text, matchedKeyword, options = {}) {
  const lower = text.toLowerCase();
  const kw = matchedKeyword.toLowerCase();
  const kwIndex = lower.indexOf(kw);

  if (kwIndex === -1) return { hasPrice: false };

  // Ambil teks tepat setelah nama item (contoh: 'Eldritch Flame 10wl' atau 'Eldritch Flame : 10wl')
  const afterText = lower.slice(kwIndex + kw.length, kwIndex + kw.length + 50);

  // Ambil teks tepat sebelum nama item (contoh: '10wl Eldritch Flame')
  const beforeText = lower.slice(Math.max(0, kwIndex - 40), kwIndex);

  let totalWls = 0;
  let hasPrice = false;
  let formatted = [];

  // Kombinasi DL dan WL misal: 4dl 50wl, 4dl + 50wl, 4dl and 50wl (boleh diawali for/each/ea/only/is)
  const lead = '^[^a-zA-Z0-9]*(?:(?:for|each|ea|only|is)\\b[^a-zA-Z0-9]*)?';
  const comboDlWl = afterText.match(new RegExp(`${lead}\\b(\\d+(?:[.,]\\d+)*)\\s*(?:dl|diamonds?|dls)\\s*(?:\\+|&|and|dan)?\\s*(\\d+(?:[.,]\\d+)*)\\s*(?:wl|world\\s*locks?|wls)\\b`, 'i'));

  const afterBgl = afterText.match(new RegExp(`${lead}\\b(\\d+(?:[.,]\\d+)*)\\s*(?:bgl|blue\\s*gems?)\\b`, 'i'));
  const afterDl = afterText.match(new RegExp(`${lead}\\b(\\d+(?:[.,]\\d+)*)\\s*(?:dl|diamonds?|dls)\\b`, 'i'));
  const afterWl = afterText.match(new RegExp(`${lead}\\b(\\d+(?:[.,]\\d+)*)\\s*(?:wl|world\\s*locks?|wls)\\b`, 'i'));

  if (comboDlWl) {
    const dlVal = parseNum(comboDlWl[1]);
    const wlVal = parseNum(comboDlWl[2]);
    totalWls = (dlVal * WL_PER_DL) + wlVal;
    formatted.push(`${dlVal} DL ${wlVal} WL`);
    hasPrice = true;
  } else if (afterBgl) {
    const val = parseNum(afterBgl[1]);
    totalWls = val * WL_PER_BGL;
    formatted.push(`${val} BGL`);
    hasPrice = true;
  } else if (afterDl) {
    const val = parseNum(afterDl[1]);
    totalWls = val * WL_PER_DL;
    formatted.push(`${val} DL`);
    hasPrice = true;
  } else if (afterWl) {
    const val = parseNum(afterWl[1]);
    totalWls = val;
    formatted.push(`${val} WL`);
    hasPrice = true;
  }

  // Jika tidak ditemukan di afterText, periksa beforeText
  if (!hasPrice) {
    const beforeComboDlWl = beforeText.match(/\b(\d+(?:[.,]\d+)*)\s*(?:dl|diamonds?|dls)\s*(?:\+|&|and|dan)?\s*(\d+(?:[.,]\d+)*)\s*(?:wl|world\s*locks?|wls)\s*[^a-zA-Z0-9]*$/i);
    const beforeBgl = beforeText.match(/\b(\d+(?:[.,]\d+)*)\s*(?:bgl|blue\s*gems?)\s*[^a-zA-Z0-9]*$/i);
    const beforeDl = beforeText.match(/\b(\d+(?:[.,]\d+)*)\s*(?:dl|diamonds?|dls)\s*[^a-zA-Z0-9]*$/i);
    const beforeWl = beforeText.match(/\b(\d+(?:[.,]\d+)*)\s*(?:wl|world\s*locks?|wls)\s*[^a-zA-Z0-9]*$/i);

    if (beforeComboDlWl) {
      const dlVal = parseNum(beforeComboDlWl[1]);
      const wlVal = parseNum(beforeComboDlWl[2]);
      totalWls = (dlVal * WL_PER_DL) + wlVal;
      formatted.push(`${dlVal} DL ${wlVal} WL`);
      hasPrice = true;
    } else if (beforeBgl) {
      const val = parseNum(beforeBgl[1]);
      totalWls = val * WL_PER_BGL;
      formatted.push(`${val} BGL`);
      hasPrice = true;
    } else if (beforeDl) {
      const val = parseNum(beforeDl[1]);
      totalWls = val * WL_PER_DL;
      formatted.push(`${val} DL`);
      hasPrice = true;
    } else if (beforeWl) {
      const val = parseNum(beforeWl[1]);
      totalWls = val;
      formatted.push(`${val} WL`);
      hasPrice = true;
    }
  }

  // Opsi angka polos tanpa satuan wl/dl (misal: 'sell tgrod 10 at femw')
  if (!hasPrice && options.allowNoUnitPrice) {
    const afterBare = afterText.match(new RegExp(`${lead}\\b(\\d+(?:[.,]\\d+)*)\\b(?!\\s*(?:stock|pcs|x|seed|seeds|block|blocks|lvl|level)\\b)`, 'i'));
    if (afterBare) {
      const val = parseNum(afterBare[1]);
      const useDl = (options.maxWlsAllowed || 0) >= WL_PER_DL && val < WL_PER_DL;
      totalWls = useDl ? val * WL_PER_DL : val;
      formatted.push(useDl ? `${val} DL` : `${val} WL`);
      hasPrice = true;
    }
  }

  return {
    hasPrice,
    totalWls: Math.round(totalWls),
    formatted: formatted.join(' ') || ''
  };
}

/**
 * Evaluasi pesan chat terhadap watchlist item trading user
 * KETAT:
 * 1. HANYA MENERIMA PENJUALAN (SELL / S> / WTS / JUAL)!
 * 2. TOLAK 100% ORANG YANG INGIN BELI (BUY / B> / WTB / BELI)!
 * 3. HANYA AMBIL HARGA YANG BERADA PERSIS DI DEKAT NAMA ITEM TARGET!
 * 4. MENDUKUNG DAFTAR BARANG YANG DIPISAH SLASH '/', '|', '•', ';', ATAU BARIS BARU!
 * 5. MENAMPILKAN SEMUA ITEM YANG COCOK DALAM SATU PESAN (BUKAN HANYA 1)!
 */
function evaluateTradeMessage(rawMessage, watchlist, options = {}) {
  const cleaned = cleanDiscordMessage(rawMessage);
  const lines = cleaned.split(/\n+/);
  const hasAnyBuy = lines.some(l => isBuyLine(l));
  const hasCleanSell = lines.some(l => isSellLine(l));

  const matchedDeals = [];
  const seenItems = new Set();
  let currentMode = null; // 'sell' | 'buy' | null

  for (const line of lines) {
    const lineTrimmed = line.trim();
    if (!lineTrimmed) continue;

    if (isBuyLine(lineTrimmed)) {
      currentMode = 'buy';
    } else if (isSellLine(lineTrimmed)) {
      currentMode = 'sell';
    }

    const segments = lineTrimmed.split(/[/|•;]+/);
    let segMode = currentMode;

    for (const seg of segments) {
      const trimmed = seg.trim();
      if (!trimmed) continue;

      if (isBuyLine(trimmed)) {
        segMode = 'buy';
        continue;
      }
      if (isSellLine(trimmed)) {
        segMode = 'sell';
      }

      const effectiveSell = segMode === 'sell' || (segMode === null && hasCleanSell && !hasAnyBuy);
      if (!effectiveSell) continue;

      for (const target of watchlist) {
        // Jika item ini sudah pernah tertangkap di segmen sebelumnya, lewati agar tidak dobel
        if (seenItems.has(target.name)) continue;

        const itemName = target.name.toLowerCase();
        const aliases = (target.aliases || []).map(a => a.toLowerCase());
        const allKeywords = [itemName, ...aliases];

        const matchedKw = allKeywords.find(k => {
          const regex = new RegExp(`(?:^|[^a-zA-Z0-9])${escapeRegex(k)}(?:$|[^a-zA-Z0-9])`, 'i');
          return regex.test(trimmed);
        });

        if (matchedKw) {
          const maxWlsAllowed = priceToWls(target.maxBgl || 0, target.maxDl || 0, target.maxWl || 0);

          // Ekstrak harga KHUSUS untuk item ini di dalam segmennya!
          const price = extractItemSpecificPrice(trimmed, matchedKw, {
            allowNoUnitPrice: options.allowNoUnitPrice !== false,
            maxWlsAllowed
          });

          if (!price.hasPrice) {
            // Tidak ada harga spesifik untuk item ini -> TOLAK!
            continue;
          }

          if (price.totalWls <= maxWlsAllowed) {
            seenItems.add(target.name);
            matchedDeals.push({
              targetItem: target.name,
              detectedPrice: price.formatted,
              maxAllowed: `${target.maxBgl || 0} BGL ${target.maxDl || 0} DL ${target.maxWl || 0} WL`.replace(/^0 BGL | 0 WL$/g, '').trim(),
              dealReason: `🔥 HARGA MASUK TARGET! (${price.formatted} <= Target)`,
              matchedSegment: trimmed
            });
          }
        }
      }
    }
  }

  return matchedDeals.length > 0 ? matchedDeals : null;
}

module.exports = {
  priceToWls,
  cleanDiscordMessage,
  extractItemSpecificPrice,
  extractWorld,
  isBuyLine,
  isSellLine,
  evaluateTradeMessage
};
