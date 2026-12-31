import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {normalizePaintingBoardSearch,paintingBoardSearchPredicate,decodePaintingBoardCursor,encodePaintingBoardCursor} from '../src/shared/utils/paintingBoardSearch.ts';
const fixtures=()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE creation_board (id TEXT PRIMARY KEY,title TEXT NOT NULL,updated_at INTEGER NOT NULL);
 CREATE TABLE creation (id TEXT PRIMARY KEY,board_id TEXT NOT NULL,brief TEXT,prompt TEXT NOT NULL);
 INSERT INTO creation_board VALUES ('new','Kedi',100),('old','İstanbul ÇİÇEK',90),('deep','Study',80),('pct','100%_literal',70),('other','Bird',60);
 INSERT INTO creation VALUES ('newest','deep',NULL,'ordinary'),('a','deep','Deniz ÖRNEĞİ','secret machine instruction'),('b','other',NULL,'secret machine instruction'),('c','old',NULL,'hi');`);
 return db;
};
function search(db,raw,limit=99,cursor){
 const term=normalizePaintingBoardSearch(raw);
 const p=paintingBoardSearchPredicate(term);
 const after=cursor?decodePaintingBoardCursor(cursor,term):null;
 const clauses=[p?.sql,after?'(creation_board.updated_at < ? OR (creation_board.updated_at = ? AND creation_board.id < ?))':null].filter(Boolean);
 return db.prepare('SELECT id,updated_at FROM creation_board '+(clauses.length?'WHERE '+clauses.join(' AND '):'')+' ORDER BY updated_at DESC,id DESC LIMIT ?').all(...(p?.params??[]),...(after?[after.updatedAt,after.updatedAt,after.id]:[]),limit);
}
test('searches all stored boards and older visible briefs, Turkish letters folded',()=>{
 const db=fixtures();try{
 assert.deepEqual(search(db,'istanbul cicek').map(x=>x.id),['old']);
 assert.deepEqual(search(db,'DENİZ örneği').map(x=>x.id),['deep']);
 assert.deepEqual(search(db,'secret machine instruction').map(x=>x.id),['other']);
 }finally{db.close()}
});
test('SQLite search matches literals not wildcard/injection, empty criteria preserves browse order',()=>{
 const db=fixtures();try{
 assert.deepEqual(search(db,'%_').map(x=>x.id),['pct']);
 assert.deepEqual(search(db,"' OR 1=1 --").map(x=>x.id),[]);
 assert.deepEqual(search(db,'   ').map(x=>x.id),['new','old','deep','pct','other']);
 }finally{db.close()}
});
test('pagination cursor stays attached to same folded query; legacy browse cursor remains valid',()=>{
 const db=fixtures();try{
 db.exec("INSERT INTO creation_board VALUES ('a','CICEK',101),('b','çiçek',101)");
 const q=normalizePaintingBoardSearch('ÇİÇEK');const first=search(db,q,1)[0];
 const cursor=encodePaintingBoardCursor({id:first.id,updatedAt:first.updated_at},q);
 assert.equal(first.id,'b');assert.deepEqual(search(db,'cicek',10,cursor).map(x=>x.id),['a','old']);
 assert.throws(()=>search(db,'kedi',10,cursor));
 assert.deepEqual(decodePaintingBoardCursor('{"id":"new","updatedAt":100}',''),{id:'new',updatedAt:100});
 assert.throws(()=>decodePaintingBoardCursor('{"id":"new","updatedAt":100}','kedi'));
 }finally{db.close()}
});
test('bounded inputs, control characters and forged cursor fields rejected',()=>{
 assert.throws(()=>normalizePaintingBoardSearch('x'.repeat(121)));
 assert.throws(()=>normalizePaintingBoardSearch('x\0y'));
 assert.throws(()=>normalizePaintingBoardSearch({search:'abc'}));
 for(const c of ['{}','null','{"id":"a","updatedAt":-1}','{"id":"a","updatedAt":1,"search":"kedi","extra":true}','{"id":"","updatedAt":1}','{"id":"a","updatedAt":1.5}'])assert.throws(()=>decodePaintingBoardCursor(c,''));
});
test('production local gallery uses query scope and hides stale results during debounce or selection edits',()=>{
 const service=readFileSync(new URL('../src/backend/data/services/PaintingService.ts',import.meta.url),'utf8');
 const hook=readFileSync(new URL('../src/frontend/data/paintings/usePaintings.ts',import.meta.url),'utf8');
 const view=readFileSync(new URL('../src/frontend/features/drawings/components/PaintingBoardList.tsx',import.meta.url),'utf8');
 assert.ok(service.includes('paintingBoardSearchPredicate(search)')&&service.includes('searchPredicate?.sql.split')&&service.includes('sql.raw(searchParts[0])')&&service.includes('searchPredicate.params'));
 assert.ok(hook.includes('query: search ? { search } : undefined'));
 assert.ok(view.includes('useDebouncedValue')&&view.includes('isSearchPending ? []')&&view.includes('disabled={isEditing}')&&view.includes('painting.home.searchEmpty'));
});
