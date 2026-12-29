import {useState} from 'react';
import {targetPrice} from './pricing';

export function Preferences({saveSettings,categories=['Pokémon','Supplies','Other']}) {
  const [name,setName]=useState('');
  return (
    <form className="panel stack" onSubmit={e=>{e.preventDefault();if(name.trim()&&!categories.some(c=>c.toLowerCase()===name.trim().toLowerCase()))saveSettings({categories:[...categories,name.trim()]}).catch(()=>{});setName('');}}>
      <h2>Categories</h2>
      <div className="line">{categories.map(c=><button type="button" aria-label={'Remove category '+c} key={c} onClick={()=>saveSettings({categories:categories.filter(x=>x!==c)}).catch(()=>{})}>{c} ×</button>)}</div>
      <div className="line"><input aria-label="New category" placeholder="New category" required value={name} onChange={e=>setName(e.target.value)}/><button>Add category</button></div>
      <p>Removing a category keeps existing stock unchanged.</p>
    </form>
  );
}

export function BulkPrices({items,fees,upsertItems,ids,close}) {
  const [basis,setBasis]=useState('Fixed price');
  const [method,setMethod]=useState('Margin');
  const [target,setTarget]=useState(30);
  const [error,setError]=useState('');
  async function submit(e){
    e.preventDefault();
    setError('');
    const fields=new FormData(e.target);
    const cost=fields.get('cost');
    const value=fields.get('price');
    if(!cost&&!value&&basis!=='Profit target')return setError('Enter a buy cost or a selling price.');
    let invalid=false;
    const changed=[];
    for(const item of items){
      if(!ids.includes(item.id))continue;
      const next={...item};
      if(cost!=='')next.cost=Number(cost);
      if(basis==='Profit target') {
        if(next.cost==null){invalid=true;}
        else {
          next.price=targetPrice(next.cost,fees,Number(target),method==='Markup');
          if(next.price===null)invalid=true;
        }
      } else if(value!==''){
        if(basis==='Fixed price')next.price=Number(value);
        else if(item.market)next.price=Math.round(item.market*Number(value))/100;
        else invalid=true;
      }
      changed.push(next);
    }
    if(invalid)return setError('Check that all selected products have a buy cost / market price and the target is attainable.');
    try {
      await upsertItems(changed);
      close();
    } catch (err) {
      setError(err.message);
    }
  }
  return <form className="stack" onSubmit={submit}>
    <h2>Update {ids.length} selected</h2>
    <label>Buy cost ($)<input name="cost" type="number" min="0" step=".01" placeholder="Leave unchanged"/></label>
    <label>Price<select value={basis} onChange={e=>setBasis(e.target.value)}><option>Fixed price</option><option>Percentage of market</option><option>Profit target</option></select></label>
    {basis!=='Profit target' ? (
      <label>{basis==='Fixed price'?'Sale price ($)':'Market percentage'}<input key={basis} type="number" name="price" min="0" step=".01" placeholder="Leave unchanged"/></label>
    ) : (
      <div className="fields">
        <label>Method<select value={method} onChange={e=>setMethod(e.target.value)}><option>Margin</option><option>Markup</option></select></label>
        <label>Target (%)<input type="number" min="0" max={method==='Markup'?undefined:99.99} step="any" required value={target} onChange={e=>setTarget(e.target.value)}/></label>
      </div>
    )}
    {error&&<p role="alert">{error}</p>}
    <button className="primary">Apply prices</button>
  </form>;
}
