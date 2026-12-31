import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source = new URL('../src/frontend/features/paintings/', import.meta.url);
const {localComparisonImage, comparisonImageIds, toggleComparisonSelection, comparisonPair} = await import(new URL('utils/paintingImageComparison.ts',source));
const img=(fileEntryId,mediaType='image/png',uri='file:///data/files/a.png')=>({fileEntryId,mediaType,uri});
test('comparison only accepts resolved local raster files, never remote URLs or SVG',()=>{
 assert.equal(localComparisonImage(img('one')),true);
 for (const uri of ['https://a.test/x.png','http://a.test/x.png','file://remote/a.png','data:image/png;base64,a','content://other/a','file:///','file:///a\x00b']) assert.equal(localComparisonImage(img('one','image/png',uri)),false);
 for (const mime of ['image/svg+xml','video/mp4','text/plain','image/unknown']) assert.equal(localComparisonImage(img('one',mime)),false);
 assert.equal(localComparisonImage(img('one','IMAGE/JPEG')),true);
});
test('eligible images include imported and generated nodes, ordered and unique; unresolved and remote omitted',()=>{
 const nodes=[{images:[img('a'),img('b','image/png','https://evil.test/x'),img('a')]},{images:[img('c','image/jpeg'),img('d','image/svg+xml')]}];
 assert.deepEqual(comparisonImageIds(nodes),['a','c']);
});
test('comparison selection caps at two, denies unknown ids, allows remove and preserves chosen order',()=>{
 const ids=['a','b','c']; let selected=toggleComparisonSelection(new Set(), 'b', ids);
 selected=toggleComparisonSelection(selected,'a',ids);
 assert.deepEqual([...selected],['b','a']);
 assert.deepEqual([...toggleComparisonSelection(selected,'c',ids)],['b','a']);
 assert.deepEqual([...toggleComparisonSelection(selected,'unknown',ids)],['b','a']);
 selected=toggleComparisonSelection(selected,'b',ids);
 assert.deepEqual([...selected],['a']);
 assert.deepEqual(comparisonPair(toggleComparisonSelection(selected,'c',ids),ids),['a','c']);
});
test('comparison pair must contain exactly two current eligible ids',()=>{
 assert.equal(comparisonPair(new Set(),['a','b']),null);
 assert.equal(comparisonPair(new Set(['a','b','c']),['a','b','c']),null);
 assert.equal(comparisonPair(new Set(['a','deleted']),['a','b']),null);
 assert.deepEqual(comparisonPair(new Set(['b','a']),['a','b']),['b','a']);
});
test('native entry points open compare separately from share, then show local comparison',()=>{
 const read=(p)=>readFileSync(new URL(p,source),'utf8');
 assert.ok(read('components/PaintingOverviewChrome.tsx').includes("id: 'compare-images'"));
 assert.ok(read('components/PaintingFocusChrome.tsx').includes("id: 'compare-images'"));
 assert.ok(read('components/PaintingBoardWorkspace.tsx').includes('comparisonImageIds(board.nodes.values())'));
 const selection=read('components/PaintingImageSelection.tsx');
 assert.ok(selection.includes('toggleComparisonSelection')&&selection.includes('PaintingImageComparison')&&selection.includes('comparisonPair(selected, ids)'));
 const view=read('components/PaintingImageComparison.tsx');
 assert.ok(view.includes('useResolvedFile')&&view.includes('localComparisonImage')&&view.includes('contentFit="contain"')&&view.includes('allowDownscaling'));
});
