import {describe, expect, it} from 'vitest';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import { askHistory, calendarDay, chapters, highlights, historyTitle, placesByVisits, routeSummary } from '../src/scrapbook/history.js';

function stop(id:string, fields:Partial<AtlasMemory>={}):AtlasMemory {
  return {id, title:'Coast walk', place:'Lisbon, Portugal', lat:38.72, lon:-9.1, timeMs:Date.UTC(2019,5,18,15),
    whenDate:'June 18, 2019',whenTime:'4 PM',tod:'day',gradient:'',...fields};
}
const coast=stop('coast',{narrative:'Shells on the beach', people:['person:jose'],media:{url:'data:image/jpeg;base64,/9j/AAAA'}});
const south=stop('south',{title:'In the park',lat:-31.9,lon:115.8,place:'Perth',day:'2019-06-20',timeMs:Date.UTC(2019,5,20)});
describe('history on this map',()=>{
  it('understands the season at each place and uses recorded evidence of the coast',()=>{
    expect(askHistory([coast,south],'Show me every summer I spent near the ocean')).toEqual([coast]);
    expect(askHistory([coast,south],'Winter in Perth')).toEqual([south]);
    expect(askHistory([coast,south],'with José in 2019')).toEqual([coast]);
    expect(askHistory([coast,south],'Photos in June')).toEqual([coast]);
    expect(askHistory([coast,south],'in 2018')).toEqual([]);
  });
  it('respects a place date, including an evening across UTC midnight',()=>{
    const m=stop('midnight',{timeMs:Date.UTC(2020,0,1,3), timeZone:'America/Los_Angeles'});
    expect(calendarDay(m)).toBe('2019-12-31');
    expect(askHistory([m],'December 2019')).toEqual([m]);
    expect(calendarDay({...m,day:'2015'})).toBe('2015');
    expect(askHistory([{...m,undated:true}],'winter')).toEqual([]);
    expect(askHistory([{...m,timeEstimated:true}],'winter')).toEqual([]);
  });
  it('groups return visits by distinct days, preserving each chapter',()=>{
    const back=stop('return',{day:'2019-07-02',timeMs:Date.UTC(2019,6,2)});
    const rows=[coast,stop('two'),south,back];
    expect(placesByVisits(rows)[0]).toMatchObject({days:2,rows:[coast,rows[1],back]});
    expect(chapters(rows).map(c=>c.name)).toEqual(['Lisbon','Perth','Lisbon']);
    expect(historyTitle(rows.slice(0,3))).toBe('Lisbon to Perth');
    expect(routeSummary(rows).legs).toHaveLength(3);
  });
  it('keeps a short private cut chronological, retaining the endpoints',()=>{
    const rows=Array.from({length:300},(_,i)=>stop(String(i),{timeMs:i*10000}));
    const cut=highlights([...rows].reverse());
    expect(cut).toHaveLength(12);
    expect(cut[0]).toBe(rows[0]);
    expect(cut[11]).toBe(rows[299]);
    expect(new Set(cut).size).toBe(12);
    expect(rows).toHaveLength(300);
  });
});

