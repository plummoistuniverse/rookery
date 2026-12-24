import { pieceSvg } from './art.js';
import { squarePoint, piecesFromFen } from './lib/board-data.js';

// Decorative overlays never receive input or change the underlying position.
export function createBoardMotion(board, layer) {
  const active = new Set();
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  let hiddenPieces = [];
  function clear() {
    for (const animation of active) animation.cancel();
    active.clear();
    for (const node of hiddenPieces) node.style.visibility = '';
    hiddenPieces = [];
    layer.replaceChildren(); layer.className = 'board-effect';
    delete layer.dataset.motion;
  }
  function animate(node, frames, options) {
    const animation = node.animate(frames, { duration: 440, easing: 'cubic-bezier(.18,.7,.25,1)', fill: 'both', ...options });
    active.add(animation);
    animation.finished.then(() => {active.delete(animation);node.remove();}, () => {});
    return animation;
  }
  function sprite(square, piece, orientation, opacity = 1) {
    const point = squarePoint(square, orientation), node = document.createElement('span');
    node.className = 'motion-piece';
    Object.assign(node.style, { position:'absolute',left:`${point.x*12.5}%`,top:`${point.y*12.5}%`,width:'12.5%',height:'12.5%',display:'grid',placeItems:'center',opacity:String(opacity) });
    node.innerHTML = pieceSvg(piece.type, piece.color);
    node.firstElementChild.style.width = '86%';node.firstElementChild.style.height = '86%';
    layer.append(node);return node;
  }
  function burst(square, orientation, color, big=false) {
    const at = squarePoint(square,orientation), width = board.clientWidth/8;
    for(let i=0;i<(big?14:7);i++) {
      const dot=document.createElement('i'), angle=i*2.39996, distance=width*(big?.9:.5);
      Object.assign(dot.style,{position:'absolute',left:`${(at.x+.5)*12.5}%`,top:`${(at.y+.5)*12.5}%`,width:i%3?'5px':'8px',height:i%3?'5px':'8px',background:color,boxShadow:'1px 1px #2e254544'});
      layer.append(dot);
      animate(dot,[{transform:'translate(0,0) scale(0)',opacity:0},{offset:.25,opacity:1,transform:`translate(${Math.cos(angle)*distance*.4}px,${Math.sin(angle)*distance*.4}px) scale(1)`},{transform:`translate(${Math.cos(angle)*distance}px,${Math.sin(angle)*distance+12}px) scale(.2)`,opacity:0}],{duration:big?780:500,delay:140,easing:'ease-out'});
    }
  }
  function play({beforeFen,afterFen,move,orientation='w',enabled=true,classification,color='#e8bd54'}) {
    clear();
    if(!enabled || media.matches || document.body.classList.contains('no-motion') || !beforeFen || beforeFen===afterFen || !move)return;
    const before=piecesFromFen(beforeFen), after=piecesFromFen(afterFen);
    // Only animate a genuine forward move from the position actually on screen.
    const moving=before.get(move.from);
    if(!moving || moving.color!==move.color || after.has(move.from) || !after.has(move.to))return;
    const flags=move.flags||'', castle=flags.includes('k')||flags.includes('q');
    layer.dataset.motion=move.promotion?'promotion':castle?'castle':move.captured?'capture':moving.type==='n'?'knight':'travel';
    const travel=(from,to,piece,knight=false)=>{
      const a=squarePoint(from,orientation),b=squarePoint(to,orientation),size=board.clientWidth/8;
      const dx=(b.x-a.x)*size,dy=(b.y-a.y)*size,node=sprite(from,piece,orientation);
      const target=board.querySelector(`[data-square="${to}"] .piece-shell`);
      if(target){target.style.visibility='hidden';hiddenPieces.push(target);}
      const frames=knight?[{transform:'translate(0,0)'},{offset:.45,transform:`translate(${dx*.5}px,${dy*.5-size*.5}px) rotate(-8deg)`},{transform:`translate(${dx}px,${dy}px) rotate(0deg)`}]:[{transform:'translate(0,0)'},{offset:.82,transform:`translate(${dx}px,${dy-3}px) scale(1.04,.96)`},{transform:`translate(${dx}px,${dy}px) scale(1)`}];
      const animation=animate(node,frames,{duration:knight?480:380});
      animation.finished.then(()=>{if(target)target.style.visibility='';},()=>{});
    };
    if(move.captured){const captureSquare=flags.includes('e')?`${move.to[0]}${move.from[1]}`:move.to,captured=before.get(captureSquare);if(captured){const ghost=sprite(captureSquare,captured,orientation);animate(ghost,[{transform:'scale(1)',opacity:1},{transform:'translateY(-14px) scale(.25) rotate(16deg)',opacity:0}],{duration:300});}burst(move.to,orientation,color);}
    travel(move.from,move.to,moving,moving.type==='n');
    if(castle){const rank=move.from[1],kingSide=flags.includes('k'),from=`${kingSide?'h':'a'}${rank}`,to=`${kingSide?'f':'d'}${rank}`;travel(from,to,before.get(from)||{type:'r',color:move.color});}
    if(move.promotion || move.san.endsWith('#') || ['brilliant','great'].includes(classification))burst(move.to,orientation,color,true);
    if(move.san.endsWith('#')){const label=document.createElement('span');label.textContent='Checkmate!';Object.assign(label.style,{position:'absolute',left:'50%',top:'43%',padding:'8px 18px',background:'#2e2545',color:'#ffe49a',font:'600 30px var(--pixel)',boxShadow:'0 0 0 4px #ffe49a',whiteSpace:'nowrap'});layer.append(label);animate(label,[{transform:'translate(-50%,12px) scale(.85)',opacity:0},{offset:.2,transform:'translate(-50%,0) scale(1)',opacity:1},{offset:.8,opacity:1},{transform:'translate(-50%,-16px)',opacity:0}],{duration:1300});}
  }
  media.addEventListener('change',clear);
  return {play,clear,destroy(){clear();media.removeEventListener('change',clear);}};
}
