/** Lexiny plakátky: výpis a mazání (i z uložených dat), nástroje pro Lexu a Ondika. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { pripravitTest } from './pomocnik.ts';

const DATA = pripravitTest('plakatky');
const lexa = await import('../server/lexa.ts');
const { CHAT_AGENTS } = await import('../server/ondik.ts');
const { JEN_OD_UZIVATELE } = await import('../server/bit-chat.ts');

const ulozene = () => JSON.parse(readFileSync(path.join(DATA, 'lexa-plakaty.json'), 'utf8')) as { id: string }[];
const novy = (title: string) => lexa.savePoster({ topic: 'test', title, summary: 'Shrnutí.', sections: [] });

describe('plakátky', () => {
  test('výpis vrací id, titulek a datum vytvoření', async () => {
    const p = await novy('První plakátek');
    const out = JSON.parse(await lexa.runLexaTool('seznam_plakatku', {}));
    assert.deepEqual(out.plakatky[0], { id: p.id, titulek: 'První plakátek', vytvoreno: p.createdAt });
  });

  test('smazání odstraní plakátek z uložených dat i z výpisu', async () => {
    const a = await novy('Zůstane');
    const b = await novy('Smazat');
    const out = JSON.parse(await lexa.runLexaTool('smazat_plakatek', { id: b.id }));
    assert.deepEqual(out, { smazano: true, id: b.id, titulek: 'Smazat' });
    assert.ok(!ulozene().some((p) => p.id === b.id));
    assert.ok(ulozene().some((p) => p.id === a.id));
    assert.ok(!(await lexa.listPosters()).some((p) => p.id === b.id));
  });

  test('neexistující id skončí chybou', async () => {
    await assert.rejects(lexa.runLexaTool('smazat_plakatek', { id: 'neni' }), /neexistuje/);
    assert.equal(await lexa.deletePoster('neni'), null);
  });

  test('nástroje mají Lexa i Ondik, mazat jde jen na pokyn uživatele', async () => {
    const jmena = (id: string) => (CHAT_AGENTS[id].tools ?? []).map((t) => ('name' in t ? t.name : ''));
    for (const id of ['lexa', 'ondik']) {
      assert.ok(jmena(id).includes('seznam_plakatku'), id);
      assert.ok(jmena(id).includes('smazat_plakatek'), id);
    }
    assert.ok(JEN_OD_UZIVATELE.has('smazat_plakatek'));
    const p = await novy('Přes Ondika');
    await CHAT_AGENTS.ondik.runTool!('smazat_plakatek', { id: p.id });
    assert.ok(!ulozene().some((x) => x.id === p.id));
  });
});
