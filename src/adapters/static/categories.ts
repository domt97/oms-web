import type { Category } from '../../domain/catalog';
import type { CategoryPort } from '../../ports';

/**
 * TEMPORARY categories (decision 2026-12-24) until a category API exists: products carry a `categoryId` with nothing behind
 * it, so a category is a list of words looked up in product names (`domain/productFilter.inCategory`: whole words, without
 * case and accents). Accents do not count, so leave out words that mean something else without them: "gối" (pillow) and
 * "gói" (pack), "đầm" (dress) and "đậm" (strong), "chăn ga" (bedding) and "chân gà" (chicken feet). Leave out words with a second
 * meaning too: a poke bowl, a cushion foundation, a cable-knit sweater.
 */
export function createStaticCategories(): CategoryPort {
  const list: Category[] = [
    { id: 'coffee', name: 'Coffee', words: ['coffee', 'cà phê', 'cafe', 'espresso', 'latte', 'cappuccino', 'americano', 'cold brew', 'arabica', 'robusta', 'bạc xỉu'] },
    {
      id: 'clothing',
      name: 'Clothing',
      words: ['shirt', 'shirts', 'tee', 'tees', 'hoodie', 'jacket', 'jeans', 'pants', 'trousers', 'chino', 'chinos', 'dress', 'skirt', 'socks', 'tote', 'áo thun', 'áo sơ mi', 'áo khoác', 'áo dài', 'áo len', 'quần jean', 'quần short', 'chân váy'],
    },
    {
      id: 'home',
      name: 'Home',
      words: ['cushion cover', 'cushion covers', 'linen cushion', 'sofa cushion', 'pillow', 'pillows', 'candle', 'candles', 'vase', 'blanket', 'towel', 'tea set', 'ceramic', 'gốm bát tràng', 'đồ gốm sứ', 'bình gốm sứ', 'nến thơm', 'chăn ga gối đệm', 'chăn ga gối nệm', 'ga giường', 'đèn ngủ'],
    },
    {
      id: 'tech',
      name: 'Tech',
      words: ['earbuds', 'headphones', 'headset', 'keyboard', 'mouse', 'charger', 'charging cable', 'speaker', 'laptop', 'phone', 'monitor', 'usb', 'tai nghe', 'bàn phím', 'củ sạc', 'cáp sạc', 'sạc dự phòng', 'loa bluetooth', 'điện thoại'],
    },
  ];
  return { list: () => list };
}
