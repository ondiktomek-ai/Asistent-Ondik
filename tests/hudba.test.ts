/** Hudba na pozadí Jarvise: seznam skladeb, přesun staré jediné skladby, kontroly nahrávání. */
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { pripravitTest } from './pomocnik.ts';

const DATA = pripravitTest('hudba');
// stará jediná skladba z dřívější verze
writeFileSync(path.join(DATA, 'jarvis-uvod.bin'), Buffer.from('STARA-HUDBA'));
writeFileSync(path.join(DATA, 'jarvis-uvod.json'), JSON.stringify({ name: 'AC/DC – Back in Black', size: 11, type: 'audio/mpeg' }));

const hudba = await import('../server/hudba.ts');
const zdroj = (data: string) =>
  (async function* () {
    yield Buffer.from(data);
  })();

describe('hudba na pozadí', () => {
  test('stará jediná skladba se sama přesune do seznamu', async () => {
    const list = await hudba.seznamSkladeb();
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'AC/DC – Back in Black');
    assert.equal(existsSync(path.join(DATA, 'jarvis-uvod.bin')), false);
    const { data, type } = await hudba.souborSkladby(list[0].id);
    assert.equal(data.toString(), 'STARA-HUDBA');
    assert.equal(type, 'audio/mpeg');
  });

  test('přidání dalších skladeb a smazání jedné', async () => {
    const a = await hudba.pridatSkladbu('Thunderstruck', 'audio/mpeg', zdroj('AAA'));
    const b = await hudba.pridatSkladbu('Iron Man', 'audio/ogg', zdroj('BBBB'));
    assert.deepEqual((await hudba.seznamSkladeb()).map((s) => s.name), ['AC/DC – Back in Black', 'Thunderstruck', 'Iron Man']);
    assert.equal(b.size, 4);
    await hudba.smazatSkladbu(a.id);
    assert.deepEqual((await hudba.seznamSkladeb()).map((s) => s.name), ['AC/DC – Back in Black', 'Iron Man']);
    await assert.rejects(hudba.souborSkladby(a.id), /není/);
  });

  test('nahrát jde jen zvuk a ne prázdný soubor', async () => {
    await assert.rejects(hudba.pridatSkladbu('obrazek', 'image/png', zdroj('x')), /zvukový/);
    await assert.rejects(hudba.pridatSkladbu('nic', 'audio/mpeg', zdroj('')), /Prázdný/);
    await assert.rejects(hudba.smazatSkladbu('neexistuje'), /není/);
  });
});
