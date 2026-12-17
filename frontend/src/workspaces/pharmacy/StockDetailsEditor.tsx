import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ApiError } from '../../shared/api/client';
import { amendStockReceiptDetails, fetchStockReceiptForBatch, type StockReceiptDetails } from '../../shared/api/stockReceipts';
import { createSupplier, fetchSuppliers } from '../../shared/api/suppliers';
import { useAuth } from '../../shared/auth/AuthProvider';

export function StockDetailsEditor({ batchId }: { batchId: string }) {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const [details, setDetails] = useState<StockReceiptDetails | null>(null);
  const [saved, setSaved] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState('');
  const { data, error } = useQuery({ queryKey: ['stock-receipt-for-batch', batchId],
    queryFn: () => fetchStockReceiptForBatch(batchId, accessToken as string), enabled: !!accessToken });
  const { data: suppliers } = useQuery({ queryKey: ['suppliers'],
    queryFn: () => fetchSuppliers(accessToken as string), enabled: !!accessToken });
  const line = data?.receipt.lines.find((item) => item.id === data.lineId);
  useEffect(() => {
    if (!data || !line) return;
    setDetails({ supplierId: data.receipt.supplierId, invoiceNumber: data.receipt.invoiceNumber,
      deliveryNoteNumber: data.receipt.deliveryNoteNumber, invoiceDate: data.receipt.invoiceDate,
      deliveryDate: data.receipt.deliveryDate, receiptNotes: data.receipt.notes ?? '',
      batchNumber: line.batchNumber, expiryDate: line.expiryDate,
      discrepancyReason: line.discrepancyReason ?? '', lineNotes: line.notes ?? '',
      orderedQuantity: line.orderedQuantity, unitPurchaseCostMinor: line.unitPurchaseCostMinor,
      expectedRevision: data.receipt.revision,
      amendmentReason: '' });
  }, [data, line]);
  const save = useMutation({ mutationFn: () => amendStockReceiptDetails(data!.receipt.id, data!.lineId,
    details!, accessToken as string), onSuccess: () => {
    setSaved(true);
    void queryClient.invalidateQueries({ queryKey: ['stock-receipts'] });
    void queryClient.invalidateQueries({ queryKey: ['stock-reports'] });
    void queryClient.invalidateQueries({ queryKey: ['stock-receipt-for-batch'] });
  } });
  const addSupplier = useMutation({ mutationFn: () => createSupplier({ name: newSupplierName.trim() }, accessToken as string),
    onSuccess: (supplier) => {
      setNewSupplierName('');
      setDetails((current) => current ? { ...current, supplierId: supplier.id as string } : current);
      void queryClient.invalidateQueries({ queryKey: ['suppliers'] });
    } });
  const change = (field: keyof StockReceiptDetails, value: string) => {
    setDetails((current) => current ? { ...current, [field]: value } : current); setSaved(false);
  };
  if (error) return <p role="alert" className="field-error">{error instanceof ApiError ? error.message : 'Could not load the receiving details.'}</p>;
  if (!data || !details || !line) return <p>Loading receiving details…</p>;
  return <form className="stock-in-card" aria-label="Edit receiving details" onSubmit={(event) => {
    event.preventDefault(); save.mutate();
  }}>
    <h4>Supplier and receiving details</h4>
    <p>Receipt {data.receipt.receiptNumber} · {line.itemName} · {line.purchaseUnit}. Quantity changes use the approval request below. The recorded medicine and purchase unit stay fixed because stock movements refer to them.</p>
    <div className="stock-in-grid">
      <label>Supplier <select className="clinical-control" value={details.supplierId} onChange={(event) => change('supplierId', event.target.value)}>
        {!suppliers?.some((supplier) => supplier.id === details.supplierId) &&
          <option value={details.supplierId}>{data.receipt.supplierName} (inactive)</option>}
        {(suppliers ?? []).map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
      </select></label>
      <div><label>New supplier name <input className="clinical-control" value={newSupplierName}
        onChange={(event) => setNewSupplierName(event.target.value)} /></label>
        <button type="button" className="btn btn-secondary" disabled={!newSupplierName.trim() || addSupplier.isPending}
          onClick={() => addSupplier.mutate()}>Add supplier</button></div>
      <label>Invoice number <input className="clinical-control" required value={details.invoiceNumber} onChange={(event) => change('invoiceNumber', event.target.value)} /></label>
      <label>Delivery note number <input className="clinical-control" required value={details.deliveryNoteNumber} onChange={(event) => change('deliveryNoteNumber', event.target.value)} /></label>
      <label>Invoice date <input className="clinical-control" type="date" required value={details.invoiceDate} onChange={(event) => change('invoiceDate', event.target.value)} /></label>
      <label>Delivery date <input className="clinical-control" type="date" required value={details.deliveryDate} onChange={(event) => change('deliveryDate', event.target.value)} /></label>
      <label>Batch number <input className="clinical-control" required value={details.batchNumber} onChange={(event) => change('batchNumber', event.target.value)} /></label>
      <label>Expiry date <input className="clinical-control" type="date" required value={details.expiryDate} onChange={(event) => change('expiryDate', event.target.value)} /></label>
      <label>Ordered quantity <input className="clinical-control" type="number" min="1" step="1"
        value={details.orderedQuantity ?? ''} onChange={(event) => setDetails((current) => current ?
          { ...current, orderedQuantity: event.target.value === '' ? null : Number(event.target.value) } : current)} /></label>
      <label>Purchase cost per {line.purchaseUnit} (TZS) <input className="clinical-control" type="number" min="0" step="1"
        value={details.unitPurchaseCostMinor ?? ''} onChange={(event) => setDetails((current) => current ?
          { ...current, unitPurchaseCostMinor: event.target.value === '' ? null : Number(event.target.value) } : current)} /></label>
      <label>Discrepancy reason <input className="clinical-control" value={details.discrepancyReason} onChange={(event) => change('discrepancyReason', event.target.value)} /></label>
      <label>Receiving notes <textarea className="clinical-control" value={details.receiptNotes} onChange={(event) => change('receiptNotes', event.target.value)} /></label>
      <label>Line notes <textarea className="clinical-control" value={details.lineNotes} onChange={(event) => change('lineNotes', event.target.value)} /></label>
      <label>Reason for correction <textarea className="clinical-control" required value={details.amendmentReason} onChange={(event) => change('amendmentReason', event.target.value)} /></label>
    </div>
    <p>Received {line.receivedQuantity} · Accepted {line.acceptedQuantity} · Rejected {line.rejectedQuantity}. Change current stock quantity with the approval request below.</p>
    {save.error && <p role="alert" className="field-error">{save.error instanceof ApiError ? save.error.message : 'Could not save receiving details.'}</p>}
    {addSupplier.error && <p role="alert" className="field-error">{addSupplier.error instanceof ApiError ? addSupplier.error.message : 'Could not add supplier.'}</p>}
    {saved && <p role="status">Receiving details saved.</p>}
    <button type="submit" className="btn btn-primary" disabled={save.isPending}>Save receiving details</button>
  </form>;
}
