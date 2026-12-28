/**
 * Add / edit transporter dialog (FRD FR-TR-002 to FR-TR-005, FR-TR-008).
 * Onboarding collects contact and bank details only. Driver licence and vehicle
 * documents belong to trip verification, never here.
 *
 *   {open && <TransporterFormModal transporter={t} onClose={...} onSaved={(t, message) => ...} />}
 *   Leave out `transporter` to add a new one.
 */
import { useEffect, useState } from 'react';
import { Alert, Button, Input, Modal } from '../../../components/ui-kit';
import { getErrorMessage } from '../../../services/api';
import { getFieldErrors, transportersService } from '../services/transportersService';

function initialValues(t) {
  // While a bank change is waiting, edit those values; otherwise the live (approved) ones.
  // Rejected details are never pre-filled, so saving a contact change can't re-submit them.
  const bank = (t?.bank?.status === 'pending' && t?.bank?.pending) || t?.bank?.live || {};
  return {
    name: t?.name || '',
    contactPerson: t?.contactPerson || '',
    mobile: t?.mobile || '',
    whatsapp: t?.whatsapp || '',
    city: t?.city || '',
    region: t?.region || '',
    address: t?.address || '',
    regularRoutes: t?.regularRoutes || '',
    accountHolder: bank.accountHolder || '',
    bankName: bank.bankName || '',
    accountNumber: bank.accountNumber || '',
    ifsc: bank.ifsc || '',
  };
}

export default function TransporterFormModal({ transporter, onClose, onSaved }) {
  const isEdit = Boolean(transporter);
  const [initial] = useState(() => initialValues(transporter));
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [destOptions, setDestOptions] = useState(null); // [{ id, name }] once loaded
  const [destIds, setDestIds] = useState(() => (transporter?.destinations || []).map((d) => d.id));

  useEffect(() => {
    let cancelled = false;
    transportersService
      .destinations()
      .then((list) => !cancelled && setDestOptions(list))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleDest = (id) => setDestIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  const field = (name) => ({
    name,
    value: values[name],
    error: errors[name],
    onChange: (e) => {
      const { value } = e.target;
      setValues((v) => ({ ...v, [name]: value }));
      if (errors[name]) setErrors(({ [name]: _removed, ...rest }) => rest);
    },
  });

  // Most transporters use the same number for calls and WhatsApp: fill it in once.
  const copyMobileToWhatsapp = () => {
    if (!values.whatsapp && values.mobile) setValues((v) => ({ ...v, whatsapp: v.mobile }));
  };

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setFormError('');
    const bankFields = ['accountHolder', 'bankName', 'accountNumber', 'ifsc'];
    // When editing, bank details are sent only if one of them was changed in this form
    // (otherwise a contact-only edit would re-submit them for approval).
    const bankEdited = !isEdit || bankFields.some((k) => values[k] !== initial[k]);
    const payload = {
      name: values.name,
      contactPerson: values.contactPerson,
      mobile: values.mobile,
      whatsapp: values.whatsapp,
      city: values.city,
      region: values.region,
      address: values.address,
      regularRoutes: values.regularRoutes,
      // Only sent once the list has loaded, so a slow load can never wipe the destinations.
      ...(destOptions ? { destinationIds: destIds } : {}),
      bank: bankEdited
        ? {
            accountHolder: values.accountHolder,
            bankName: values.bankName,
            accountNumber: values.accountNumber,
            ifsc: values.ifsc,
          }
        : { accountHolder: '', bankName: '', accountNumber: '', ifsc: '' },
    };
    try {
      const result = isEdit
        ? await transportersService.update(transporter.code, payload)
        : await transportersService.create(payload);
      onSaved(result.transporter, result.message);
    } catch (error) {
      const fieldErrors = getFieldErrors(error);
      setErrors(fieldErrors);
      setFormError(Object.keys(fieldErrors).length ? '' : getErrorMessage(error));
      setSaving(false);
    }
  }

  const bankPending = transporter?.bank?.status === 'pending';

  return (
    <Modal
      title={isEdit ? `Edit ${transporter.name}` : 'Add transporter'}
      onClose={saving ? undefined : onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="transporter-form" loading={saving}>
            {isEdit ? 'Save changes' : 'Save transporter'}
          </Button>
        </>
      }
    >
      <form id="transporter-form" className="tr-form" onSubmit={handleSubmit} noValidate>
        {formError && <Alert tone="danger">{formError}</Alert>}

        <Input label="Company name" placeholder="Sri Murugan Transports" autoComplete="organization" {...field('name')} />
        <Input label="Contact person" placeholder="Senthil Kumar" autoComplete="name" {...field('contactPerson')} />
        <div className="tr-form__row">
          <Input
            label="Mobile number"
            placeholder="98400 12345"
            inputMode="tel"
            autoComplete="tel"
            onBlur={copyMobileToWhatsapp}
            {...field('mobile')}
          />
          <Input label="WhatsApp number" placeholder="98400 12345" inputMode="tel" {...field('whatsapp')} />
        </div>
        <div className="tr-form__row">
          <Input label="Region (optional)" placeholder="CBE, BLR, HYD, KDR/MVM" {...field('region')} />
          <Input label="City (optional)" placeholder="Chennai" autoComplete="address-level2" {...field('city')} />
        </div>
        <div className="tr-form__row">
          <Input label="Address (optional)" placeholder="Street, area" autoComplete="street-address" {...field('address')} />
        </div>
        <fieldset className="tr-dest">
          <legend>Destinations served</legend>
          <p className="tr-muted">An enquiry goes only to transporters on its route: set the region they load from and the destinations they serve.</p>
          {destOptions ? (
            <>
              <div className="tr-dest__grid">
                {destOptions.map((d) => (
                  <label key={d.id} className="tr-dest__item">
                    <input type="checkbox" checked={destIds.includes(d.id)} onChange={() => toggleDest(d.id)} />
                    <span>{d.name}</span>
                  </label>
                ))}
              </div>
              <div className="tr-dest__actions">
                <button type="button" className="tr-link" onClick={() => setDestIds(destOptions.map((d) => d.id))}>
                  Select all
                </button>
                <button type="button" className="tr-link" onClick={() => setDestIds([])}>
                  Clear
                </button>
              </div>
            </>
          ) : (
            <p className="tr-muted">Loading destinations…</p>
          )}
        </fieldset>
        <Input
          label="Regular routes (optional)"
          placeholder="Chennai – Bengaluru, Hosur – Pune"
          hint="Routes this transporter usually serves. Separate them with commas."
          {...field('regularRoutes')}
        />

        <hr className="tr-form__divider" />
        <h3 className="tr-form__section">Bank details</h3>
        {bankPending && (
          <Alert tone="warning">
            A bank change is already waiting for approval. Saving different details replaces that request.
          </Alert>
        )}
        <Input label="Account holder name" autoComplete="off" {...field('accountHolder')} />
        <Input label="Bank name" autoComplete="off" {...field('bankName')} />
        <div className="tr-form__row">
          <Input label="Account number" inputMode="numeric" autoComplete="off" {...field('accountNumber')} />
          <Input
            label="IFSC"
            placeholder="HDFC0001234"
            autoComplete="off"
            {...field('ifsc')}
            onChange={(e) => field('ifsc').onChange({ target: { value: e.target.value.toUpperCase() } })}
          />
        </div>
        <p className="tr-form__note">
          Bank details need a second approval before they can be used for payments. Leave all four empty if you don’t
          have them yet.
        </p>
      </form>
    </Modal>
  );
}
