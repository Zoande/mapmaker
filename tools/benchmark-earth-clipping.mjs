import { readFileSync } from 'node:fs';
import pc from 'polygon-clipping';
import * as polyclip from 'polyclip-ts';
const all = (layer) => JSON.parse(readFileSync('.cache/earth/ne_10m_'+layer+'.geojson')).features
  .flatMap(row => row.geometry.type === 'Polygon' ? [row.geometry.coordinates] : row.geometry.coordinates);
const land = all('land'), lakes = all('lakes');
const area = ring => Math.abs(ring.reduce((sum,[x,y],i) => {
  const [nx,ny] = ring[(i+1)%ring.length]; return sum+x*ny-y*nx;
},0)) / 2;
for (const [region, [w,s,e,n]] of [['central-med',[11.7,35.55,18.3,40.5]],['danish-straits',[8.9,54.48,13.07,57.65]]]) {
  const crop = [[[w,s],[e,s],[e,n],[w,n],[w,s]]];
  const nearby = poly => {
    let a=Infinity,b=Infinity,c=-Infinity,d=-Infinity;
    for (const [x,y] of poly[0]) { a=Math.min(a,x); b=Math.min(b,y); c=Math.max(c,x); d=Math.max(d,y); }
    return c>=w&&a<=e&&d>=s&&b<=n;
  };
  const subset=land.filter(nearby), cutLakes=lakes.filter(nearby);
  for (const [name,op] of [['polygon-clipping',pc],['polyclip-ts',polyclip]]) {
    const times=[];
    let result;
    for(let i=0;i<3;i++) {
      const t=performance.now();
      const clipped=op.intersection(subset,crop);
      result=cutLakes.length ? op.difference(clipped,cutLakes) : clipped;
      times.push(performance.now()-t);
    }
    const size=result.reduce((a,[outer,...holes])=>a+area(outer)-holes.reduce((h,r)=>h+area(r),0),0);
    console.log(JSON.stringify({region,name,ms:Math.round(times.sort((a,b)=>a-b)[1]),polygons:result.length,holes:result.reduce((a,p)=>a+p.length-1,0),area:size}));
  }
}
