import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inCategory } from '../../domain/productFilter';
import { createStaticCategories } from './categories';

const categories = createStaticCategories().list();

describe('categories (temporary word lists)', () => {
  const of = (name: string) => categories.filter((c) => inCategory({ name }, c)).map((c) => c.id);
  it('finds products in English and Vietnamese', () => {
    assert.deepEqual(of('CÀ PHÊ sữa đá'), ['coffee']);
    assert.deepEqual(of('Heavy cotton T-shirt'), ['clothing']);
    assert.deepEqual(of('Bàn phím cơ 75%'), ['tech']);
    assert.deepEqual(of('Hand-thrown tea set'), ['home']);
    assert.deepEqual(of('Bộ chăn ga gối đệm cotton'), ['home']);
    assert.deepEqual(of('Bình gốm Bát Tràng'), ['home']);
  });
  it('is not fooled by parts of words, words that differ only in accents, or a second meaning', () => {
    const others = ['Chân gà sả tắc', 'Chân gà gói 500g', 'Bạt trắng che mưa', 'Combo rau gồm su su', 'Bánh tráng Bình Hòa', 'Băng quấn tay', 'Vỏ gỏi cuốn', 'Salmon poke bowl', 'Cushion foundation', 'Cable-knit sweater'];
    for (const name of [...others, 'Steel tumbler', 'Gói hạt điều', 'Trà vị đậm', 'Combo gồm 2 món', 'Bún quán bà Tư', 'Chocolate mousse']) assert.deepEqual(of(name), [], name);
  });
});
