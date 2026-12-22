import test from 'node:test';
import assert from 'node:assert/strict';
import {glanceCards} from '../src/discovery.js';

const card = (public_id, question) => ({public_id, question});

test('the phone shows the newest questions that fit a line, then the newest of the rest', () => {
  const long = '我目前的感觉就算现在就业市场很不好，很多人失业，你有什么看法';
  const cards = [card('a', long), card('b', '如何发现自己的天赋'), card('c', long), card('d', '找工作怎么准备比较好'), card('e', 'go to market')];
  assert.deepEqual(glanceCards(cards).map(c => c.public_id), ['b', 'd']);
  assert.deepEqual(glanceCards(cards.slice(0, 3)).map(c => c.public_id), ['b', 'a']);
  assert.deepEqual(glanceCards([card('a', long), card('c', long)]).map(c => c.public_id), ['a', 'c']);
  assert.deepEqual(glanceCards([]), []);
});

test('an old short question does not displace the newest ones', () => {
  const cards = [...Array(12)].map((_, i) => card('n' + i, '一个很长很长很长很长很长很长很长很长的问题' + i));
  assert.deepEqual(glanceCards([...cards, card('old', '行动力')]).map(c => c.public_id), ['n0', 'n1']);
});
