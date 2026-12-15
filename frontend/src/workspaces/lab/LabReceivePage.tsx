import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../shared/components/PageHeader';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { useAuth } from '../../shared/auth/AuthProvider';
import { fetchMyStore } from '../../shared/api/stores';
import { confirmLabReceipt, createLabItem, fetchLabItems, updateLabItemProfile, type LabItemInput, type LabItemProfile } from '../../shared/api/labInventory';
import { LabItemsPage } from './LabItemsPage';

const categories = ['REAGENTS','TEST_KITS','TEST_STRIPS','CHEMICALS','LABORATORY_CONSUMABLES','MICROSCOPY_SUPPLIES','SAMPLE_COLLECTION_SUPPLIES','PROTECTIVE_EQUIPMENT','CLEANING_MATERIALS','OTHER_LABORATORY_SUPPLIES'];
const units = ['PIECE','TEST','KIT','PACK','BOX','BOTTLE','STRIP','PAIR','ML','L','G','KG'];
type ReceiptLine = { itemId:string; search:string; quantity:string; receivingUnit:string; factor:string; batchNumber:string; expiryDate:string; cost:string; notes:string };
const emptyLine = ():ReceiptLine => ({itemId:'',search:'',quantity:'',receivingUnit:'',factor:'',batchNumber:'',expiryDate:'',cost:'',notes:''});
const blankItem = ():LabItemInput => ({name:'',code:'',category:'REAGENTS',baseUnit:'TEST'});

export function LabReceivePage() {
  const {accessToken} = useAuth();
  const qc = useQueryClient();
  const store = useQuery({queryKey:['stores','mine'],queryFn:() => fetchMyStore(accessToken as string),enabled:!!accessToken});
  const items = useQuery({queryKey:['lab-inventory','items',store.data?.id],queryFn:() => fetchLabItems(store.data?.id as string,accessToken as string),enabled:!!store.data?.id && !!accessToken});
  const [source,setSource] = useState('SUPPLIER');
  const [sourceName,setSourceName] = useState('');
  const [reference,setReference] = useState('');
  const [date,setDate] = useState(new Date().toISOString().slice(0,10));
  const [notes,setNotes] = useState('');
  const [lines,setLines] = useState<ReceiptLine[]>([emptyLine()]);
  const [newItemLine,setNewItemLine] = useState<number|null>(null);
  const [newItem,setNewItem] = useState<LabItemInput>(blankItem);
  const [key,setKey] = useState(() => crypto.randomUUID());
  const updateLine = (index:number,value:Partial<ReceiptLine>) => {setLines(current => current.map((l,i) => i===index ? {...l,...value} : l));setKey(crypto.randomUUID());};
  const selectItem = (index:number,item:LabItemProfile) => updateLine(index,{itemId:item.itemId,search:`${item.name} · ${item.code}`,receivingUnit:item.receivingUnit,factor:String(item.baseUnitsPerPackage)});
  const create = useMutation({mutationFn:() => createLabItem(store.data?.id as string,newItem,accessToken as string),
    onSuccess:async item => {await qc.invalidateQueries({queryKey:['lab-inventory','items']}); if(newItemLine!==null) selectItem(newItemLine,item); setNewItemLine(null);setNewItem(blankItem());}});
  const confirm = useMutation({mutationFn:async () => {
    const catalog=items.data ?? [];
    for (const line of lines) {
      const item=catalog.find(i => i.itemId===line.itemId);
      if (!item) throw new Error('Select a laboratory item');
      const factor=Number(line.factor);
      if (!Number.isFinite(factor) || factor<=0 || !units.includes(line.receivingUnit)) throw new Error('Enter valid package settings');
      if (item.receivingUnit!==line.receivingUnit || item.baseUnitsPerPackage!==factor) {
        await updateLabItemProfile(store.data?.id as string,item.itemId,{description:item.description ?? '',receivingUnit:line.receivingUnit,baseUnitsPerPackage:factor,minimumStockLevel:item.minimumStockLevel,storageRequirements:item.storageRequirements ?? ''},accessToken as string);
      }
    }
    return confirmLabReceipt({idempotencyKey:key,storeId:store.data?.id as string,source,sourceName,deliveryNoteNumber:reference,receivedDate:date,notes,
      lines:lines.map(l => ({itemId:l.itemId,quantity:Number(l.quantity),receivingUnit:l.receivingUnit,batchNumber:l.batchNumber || undefined,
        expiryDate:l.expiryDate || null,unitPurchaseCostMinor:l.cost ? Number(l.cost) : null,notes:l.notes || undefined}))},accessToken as string);
  },onSuccess:() => {qc.invalidateQueries({queryKey:['lab-inventory']});setLines([emptyLine()]);setKey(crypto.randomUUID());}});
  if (store.isLoading || items.isLoading) return <FeedbackState loading>Loading receiving form…</FeedbackState>;
  if (store.isError || items.isError) return <FeedbackState>Could not load the laboratory store or items.</FeedbackState>;
  return <section><PageHeader title={<>Stock In</>} description={<>Record supplies received by the laboratory.</>} />
    <form className="lab-stock-form" onSubmit={e => {e.preventDefault();if(!confirm.isPending) confirm.mutate();}}>
      <p>For pharmacy transfers, confirm physical receipt under Stock Requests. The transfer has already credited laboratory stock.</p>
      <div className="lab-stock-form-grid"><label>Source<select className="clinical-control" value={source} onChange={e => setSource(e.target.value)}><option value="SUPPLIER">Direct supplier</option><option value="DONATION">Donation</option><option value="OPENING_STOCK">Authorized opening stock</option><option value="OTHER">Other approved source</option></select></label>
        <label>Supplier or source name<input className="clinical-control" required value={sourceName} onChange={e => setSourceName(e.target.value)} /></label>
        <label>Delivery note or reference<input className="clinical-control" value={reference} onChange={e => setReference(e.target.value)} /></label>
        <label>Date received<input className="clinical-control" type="date" required value={date} onChange={e => setDate(e.target.value)} /></label>
        <label>Notes<input className="clinical-control" value={notes} onChange={e => setNotes(e.target.value)} /></label></div>
      <h3>Received items</h3>{lines.map((line,index) => {const item=items.data?.find(i => i.itemId===line.itemId); const matches=(items.data ?? []).filter(i => i.active && `${i.name} ${i.code}`.toLowerCase().includes(line.search.toLowerCase())); return <div className="lab-stock-form" key={index}><div className="lab-stock-form-grid">
        <div className="lab-stock-item-picker"><label>Laboratory item<input className="clinical-control" role="combobox" aria-expanded={!!line.search && !line.itemId} aria-controls={`lab-item-options-${index}`} placeholder="Search item name or code" value={line.search} onChange={e => updateLine(index,{search:e.target.value,itemId:''})} /></label>
          {line.search && !line.itemId && <div className="lab-stock-item-options" id={`lab-item-options-${index}`} role="listbox">{matches.map(i => <button type="button" role="option" aria-selected="false" key={i.itemId} onClick={() => selectItem(index,i)}>{i.name} · {i.code}</button>)}{matches.length===0 && <p>No matching item.</p>}<button type="button" onClick={() => {setNewItemLine(index);setNewItem({...blankItem(),name:line.search});}}>Add new item</button></div>}</div>
        <label>Quantity received<input className="clinical-control" required type="number" step="any" min="0.000001" value={line.quantity} onChange={e => updateLine(index,{quantity:e.target.value})} /></label>
        {item && <><label>Receiving unit<select className="clinical-control" value={line.receivingUnit} onChange={e => updateLine(index,{receivingUnit:e.target.value})}>{units.map(u => <option key={u}>{u}</option>)}</select></label>
        <label>Base units per package<input className="clinical-control" required type="number" min="0.000001" step="any" value={line.factor} onChange={e => updateLine(index,{factor:e.target.value})} /></label>
        <label>Total base quantity<input className="clinical-control" readOnly value={line.quantity && line.factor ? Number(line.quantity)*Number(line.factor) : ''} /></label></>}
        <label>Batch or lot number<input className="clinical-control" value={line.batchNumber} onChange={e => updateLine(index,{batchNumber:e.target.value})} /></label>
        <label>Expiry date, if applicable<input className="clinical-control" type="date" value={line.expiryDate} onChange={e => updateLine(index,{expiryDate:e.target.value})} /></label>
        <label>Cost per receiving unit, TZS minor units<input className="clinical-control" type="number" min="0" step="1" value={line.cost} onChange={e => updateLine(index,{cost:e.target.value})} /></label>
        <label>Notes<input className="clinical-control" value={line.notes} onChange={e => updateLine(index,{notes:e.target.value})} /></label>
      </div>{lines.length>1 && <button className="btn" type="button" onClick={() => setLines(current => current.filter((_,i) => i!==index))}>Remove item</button>}</div>;})}
      <div className="result-consumption-actions"><button className="btn" type="button" onClick={() => setLines(current => [...current,emptyLine()])}>Add another item</button>
      <button className="btn btn-primary" type="submit" disabled={confirm.isPending || lines.some(l => !l.itemId || !Number(l.quantity) || Number(l.quantity)<=0 || !Number(l.factor) || Number(l.factor)<=0) || !sourceName.trim()}>{confirm.isPending ? 'Confirming…' : 'Confirm Receipt'}</button></div>
      {confirm.isSuccess && <p role="status">Receipt {confirm.data.receiptNumber} confirmed. Stock balances were updated.</p>}
      {confirm.isError && <p role="alert">Could not confirm receipt. Check item, package settings, quantities and dates.</p>}
    </form>
    {newItemLine!==null && <form className="lab-stock-form" onSubmit={e => {e.preventDefault();if(!create.isPending) create.mutate();}}><h3>Add new item</h3><div className="lab-stock-form-grid">
      <label>Name<input className="clinical-control" required value={newItem.name} onChange={e => setNewItem(v => ({...v,name:e.target.value}))} /></label>
      <label>Code<input className="clinical-control" required value={newItem.code} onChange={e => setNewItem(v => ({...v,code:e.target.value}))} /></label>
      <label>Category<select className="clinical-control" value={newItem.category} onChange={e => setNewItem(v => ({...v,category:e.target.value}))}>{categories.map(c => <option key={c} value={c}>{c.replaceAll('_',' ')}</option>)}</select></label>
      <label>Base consumption unit<select className="clinical-control" value={newItem.baseUnit} onChange={e => setNewItem(v => ({...v,baseUnit:e.target.value}))}>{units.map(u => <option key={u}>{u}</option>)}</select></label></div>
      <button className="btn btn-primary" disabled={create.isPending} type="submit">{create.isPending ? 'Adding…' : 'Add item'}</button> <button className="btn" type="button" onClick={() => setNewItemLine(null)}>Cancel</button>
      {create.isError && <p role="alert">Could not add item. Check the code and details.</p>}
    </form>}
    <LabItemsPage />
  </section>;
}
