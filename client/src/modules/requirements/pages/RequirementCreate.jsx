/**
 * Step 1 - create a requirement. Saved to MySQL through POST /api/requirements.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Calendar, FileText, MapPin, Package, Weight } from 'lucide-react';
import { Alert, Button, Card, FormSection, Input, Loader, PageHeader, Select } from '../../../components/ui-kit';
import { getErrorMessage } from '../../../services/api';
import RoutePlate from '../components/RoutePlate';
import { getFieldErrors, requirementsService } from '../services/requirementsService';
import { parseAmount, todayIso } from '../utils/format';

/** Dropdown value for "Other location": a location not in the list, added to it when the requirement is created. */
const OTHER = 'other';

const EMPTY = {
  fromLocationId: '',
  fromPlace: '',
  toLocationId: '',
  toPlace: '',
  material: '',
  quantityTonnes: '',
  vehicleTypeId: '',
  loadingDate: '',
  deliveryDate: '',
  salesOrderRef: '',
};

/** 'YYYY-MM-DD' a number of days from today, in local time. */
function isoInDays(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Quantity as typed -> tonnes rounded to 2 decimals (null when empty, NaN when not a number). */
function quantityOf(value) {
  const n = parseAmount(value);
  return n === null || Number.isNaN(n) ? n : Math.round(n * 100) / 100;
}

/** Same rules as the server, so most mistakes show before submitting. */
function validate(v, vehicleTypes = []) {
  const today = todayIso();
  const lastDay = isoInDays(365); // dates up to a year ahead
  const quantity = quantityOf(v.quantityTonnes);
  const e = {};
  if (!v.fromLocationId) e.fromLocationId = 'Choose the loading location';
  else if (v.fromLocationId === OTHER && v.fromPlace.trim().length < 2) e.fromPlace = 'Enter the loading location name';
  if (!v.toLocationId) e.toLocationId = 'Choose the destination';
  else if (v.toLocationId === OTHER && v.toPlace.trim().length < 2) e.toPlace = 'Enter the destination name';
  else if (v.toLocationId !== OTHER && v.toLocationId === v.fromLocationId) e.toLocationId = 'Destination must be different from the loading location';
  if (
    v.fromLocationId === OTHER &&
    v.toLocationId === OTHER &&
    v.fromPlace.trim() &&
    v.fromPlace.trim().toLowerCase() === v.toPlace.trim().toLowerCase()
  ) {
    e.toPlace = 'Destination must be different from the loading location';
  }
  if (!v.material.trim()) e.material = 'Enter the material';
  if (quantity === null) e.quantityTonnes = 'Enter the quantity in tonnes';
  else if (Number.isNaN(quantity)) e.quantityTonnes = 'Enter the quantity in numbers, e.g. 8.5';
  else if (!(quantity > 0)) e.quantityTonnes = 'Enter the quantity in tonnes (at least 0.01)';
  else if (quantity > 1000) e.quantityTonnes = 'Quantity can be at most 1,000 tonnes';
  if (!v.vehicleTypeId) e.vehicleTypeId = 'Choose a vehicle type';
  else if (!e.quantityTonnes && quantity > 0) {
    // The load must fit the truck (the server checks this too).
    const vt = vehicleTypes.find((x) => String(x.id) === String(v.vehicleTypeId));
    if (vt && quantity > Number(vt.capacityTonnes)) {
      e.quantityTonnes = `The ${vt.name} truck carries up to ${vt.capacityTonnes} t. Choose a bigger vehicle or split the load.`;
    }
  }
  if (!v.loadingDate) e.loadingDate = 'Choose the loading date';
  else if (v.loadingDate < today) e.loadingDate = 'The loading date can’t be in the past';
  else if (v.loadingDate > lastDay) e.loadingDate = 'Choose a loading date within the next year';
  if (v.deliveryDate && v.loadingDate && v.deliveryDate < v.loadingDate) {
    e.deliveryDate = 'Delivery date can’t be before the loading date';
  } else if (v.deliveryDate && v.deliveryDate > lastDay) {
    e.deliveryDate = 'Choose a delivery date within the next year';
  }
  return e;
}

const FIELD_ORDER = Object.keys(EMPTY);

/** When one of these is left, the field next to it is checked again (see handleBlur). */
const DEPENDENTS = { vehicleTypeId: ['quantityTonnes'], loadingDate: ['deliveryDate'], fromLocationId: ['toLocationId'] };

export default function RequirementCreate({ nav }) {
  const [lookups, setLookups] = useState(null);
  const [lookupError, setLookupError] = useState('');
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [distance, setDistance] = useState({ km: null, loading: false });
  const formRef = useRef(null);

  // Lookups (locations, vehicle types) from the database
  useEffect(() => {
    let cancelled = false;
    requirementsService
      .lookups()
      .then((data) => !cancelled && setLookups(data))
      .catch((err) => !cancelled && setLookupError(getErrorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  // Live distance preview. "Other location" names are looked up on the map a moment after typing stops.
  useEffect(() => {
    const { fromLocationId: from, toLocationId: to } = values;
    const fromPlace = from === OTHER ? values.fromPlace.trim() : '';
    const toPlace = to === OTHER ? values.toPlace.trim() : '';
    const ready =
      from && to && (from !== OTHER || fromPlace.length >= 2) && (to !== OTHER || toPlace.length >= 2) && (from === OTHER || from !== to);
    if (!ready) {
      setDistance({ km: null, loading: false, from: null, to: null });
      return undefined;
    }
    let cancelled = false;
    const typed = from === OTHER || to === OTHER;
    const timer = setTimeout(
      () => {
        setDistance((d) => ({ ...d, loading: true }));
        requirementsService
          .distance({ fromId: from, toId: to, fromPlace, toPlace })
          .then((data) => !cancelled && setDistance({ km: data.distanceKm, loading: false, from: data.from, to: data.to }))
          .catch((err) => !cancelled && setDistance({ km: null, loading: false, from: null, to: null, error: getErrorMessage(err) }));
      },
      typed ? 700 : 0
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [values.fromLocationId, values.toLocationId, values.fromPlace, values.toPlace]); // eslint-disable-line react-hooks/exhaustive-deps

  // From = loading points, To = destinations. Only the transporters who run that route are sent the enquiry.
  const DEST_ORDER = ['Chennai', 'Salem', 'Hosur', 'Sathyamangalam', 'Sivakasi', 'Mettupalayam', 'Madathukulam', 'Pochampalli', 'Bengaluru', 'Hyderabad / Andhra / Telangana', 'Aswaraopet', 'Tirunelveli', 'Kerala'];
  const rank = (n) => (DEST_ORDER.includes(n) ? DEST_ORDER.indexOf(n) : 99);
  const placeOptions = (role) =>
    (lookups?.locations || [])
      .filter((l) => l.role === role)
      .sort((a, b) => (role === 'destination' ? rank(a.name) - rank(b.name) : 0))
      .map((l) => ({ value: String(l.id), label: role === 'destination' && l.state ? `${l.name}, ${l.state}` : l.name }));
  const fromOptions = useMemo(() => placeOptions('loading'), [lookups]); // eslint-disable-line react-hooks/exhaustive-deps
  const toOptions = useMemo(() => placeOptions('destination'), [lookups]); // eslint-disable-line react-hooks/exhaustive-deps
  const vehicleOptions = useMemo(
    () => (lookups?.vehicleTypes || []).map((v) => ({ value: String(v.id), label: `${v.name} (up to ${v.capacityTonnes} t)` })),
    [lookups]
  );
  const selectedVehicle = lookups?.vehicleTypes.find((v) => String(v.id) === String(values.vehicleTypeId));
  const nameOf = (id, typed) => (id === OTHER ? typed.trim() || undefined : lookups?.locations.find((l) => String(l.id) === id)?.name);
  /** Under an "Other location" name: where it was found on the map, or that it wasn't. */
  const mapHint = (side, typed) => {
    if (typed.trim().length < 2) return 'This location will be added to the list.';
    if (distance.loading) return 'Finding it on the map…';
    const found = distance[side]?.found;
    if (found) return `Found on the map: ${found}`;
    if (distance[side]) return 'Not found on the map. Check the spelling, or add the district.';
    return 'This location will be added to the list.';
  };

  const handleChange = (event) => {
    const { name, value } = event.target;
    setValues((prev) => ({ ...prev, [name]: value }));
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: undefined }));
    if (serverError) setServerError('');
  };

  // Checks one field when the person leaves it, so a mistake shows next to the field, not only after Create.
  // Fields that depend on it (the load against the truck, the delivery date against the loading date) are checked too,
  // but only when they already have a value.
  const handleBlur = (event) => {
    const { name } = event.target;
    const next = event.relatedTarget;
    // Going to a button (Create, Cancel, Back): an error line would push the button down before the click lands.
    if (next && (next.tagName === 'BUTTON' || next.closest?.('.req-form-actions'))) return;
    if (!FIELD_ORDER.includes(name)) return;
    const all = validate(values, lookups?.vehicleTypes);
    setErrors((prev) => {
      const out = { ...prev, [name]: all[name] };
      (DEPENDENTS[name] || []).forEach((dep) => {
        if (values[dep]) out[dep] = all[dep];
      });
      return out;
    });
  };

  const focusFirstError = (errs) => {
    const first = FIELD_ORDER.find((f) => errs[f]);
    if (first) formRef.current?.querySelector(`[name="${first}"]`)?.focus();
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const nextErrors = validate(values, lookups?.vehicleTypes);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return focusFirstError(nextErrors);

    setSubmitting(true);
    setServerError('');
    try {
      const { fromPlace, toPlace, fromLocationId, toLocationId, ...rest } = values;
      const created = await requirementsService.create({
        ...rest,
        ...(fromLocationId === OTHER ? { fromPlace: fromPlace.trim() } : { fromLocationId: Number(fromLocationId) }),
        ...(toLocationId === OTHER ? { toPlace: toPlace.trim() } : { toLocationId: Number(toLocationId) }),
        vehicleTypeId: Number(values.vehicleTypeId),
        quantityTonnes: quantityOf(values.quantityTonnes),
      });
      // Replace the New form in history, so Back doesn't reopen an empty form.
      nav.toDetail(created.requirementNo, { replace: true });
    } catch (err) {
      const fieldErrors = getFieldErrors(err);
      setErrors(fieldErrors);
      setServerError(getErrorMessage(err));
      focusFirstError(fieldErrors);
      setSubmitting(false);
    }
  };

  return (
    <div className="req-page">
      <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={nav.toList} className="req-back">
        All requirements
      </Button>
      <PageHeader title="New requirement" subtitle="Step 1 of 8: describe the load and where it goes" />

      {lookupError && <Alert tone="danger">{lookupError}</Alert>}

      {!lookups && !lookupError ? (
        <Loader showLabel label="Loading form" />
      ) : (
        lookups && (
          <div className="req-two-col">
            <Card title="Requirement details">
              <form ref={formRef} className="req-form" onSubmit={handleSubmit} noValidate>
                {serverError && <Alert tone="danger">{serverError}</Alert>}

                <p className="req-required-note">
                  <span className="field__required" aria-hidden="true">
                    *
                  </span>{' '}
                  Required fields
                </p>

                <FormSection title="Route" description="Where the load is picked up and where it goes">
                  <div className="req-form-grid">
                    <Select
                      label="Loading point"
                      name="fromLocationId"
                      required
                      placeholder="Choose loading point"
                      options={fromOptions}
                      value={values.fromLocationId}
                      onChange={handleChange}
                      onBlur={handleBlur}
                      error={errors.fromLocationId}
                      disabled={submitting}
                    />
                    <Select
                      label="Destination"
                      name="toLocationId"
                      required
                      placeholder="Choose destination"
                      options={toOptions}
                      value={values.toLocationId}
                      onChange={handleChange}
                      onBlur={handleBlur}
                      error={errors.toLocationId}
                      disabled={submitting}
                    />
                  </div>

                  {(values.fromLocationId === OTHER || values.toLocationId === OTHER) && (
                    <div className="req-form-grid">
                      {values.fromLocationId === OTHER ? (
                        <Input
                          label="Loading location name"
                          name="fromPlace"
                          required
                          icon={MapPin}
                          placeholder="e.g. Sriperumbudur"
                          maxLength={120}
                          value={values.fromPlace}
                          onChange={handleChange}
                          onBlur={handleBlur}
                          error={errors.fromPlace}
                          hint={mapHint('from', values.fromPlace)}
                          disabled={submitting}
                        />
                      ) : (
                        <span />
                      )}
                      {values.toLocationId === OTHER ? (
                        <Input
                          label="Destination name"
                          name="toPlace"
                          required
                          icon={MapPin}
                          placeholder="e.g. Tirupur"
                          maxLength={120}
                          value={values.toPlace}
                          onChange={handleChange}
                          onBlur={handleBlur}
                          error={errors.toPlace}
                          hint={mapHint('to', values.toPlace)}
                          disabled={submitting}
                        />
                      ) : (
                        <span />
                      )}
                    </div>
                  )}
                </FormSection>

                <FormSection title="Load" description="What is being moved, and the truck it needs">
                  <Input
                    label="Material"
                    name="material"
                    required
                    icon={Package}
                    placeholder="Packaged FMCG goods"
                    maxLength={200}
                    value={values.material}
                    onChange={handleChange}
                    onBlur={handleBlur}
                    error={errors.material}
                    disabled={submitting}
                  />

                  <div className="req-form-grid">
                    <Input
                      label="Quantity (tonnes)"
                      name="quantityTonnes"
                      required
                      inputMode="decimal"
                      icon={Weight}
                      placeholder="8"
                      value={values.quantityTonnes}
                      onChange={handleChange}
                      onBlur={handleBlur}
                      error={errors.quantityTonnes}
                      hint={selectedVehicle ? `A ${selectedVehicle.name} truck carries up to ${selectedVehicle.capacityTonnes} t` : undefined}
                      disabled={submitting}
                    />
                    <Select
                      label="Vehicle type"
                      name="vehicleTypeId"
                      required
                      placeholder="Choose a vehicle"
                      options={vehicleOptions}
                      value={values.vehicleTypeId}
                      onChange={handleChange}
                      onBlur={handleBlur}
                      error={errors.vehicleTypeId}
                      disabled={submitting}
                    />
                  </div>
                </FormSection>

                <FormSection title="Dates and reference" description="When the truck must load, and your own order number">
                  <div className="req-form-grid">
                    <Input
                      label="Loading date"
                      name="loadingDate"
                      required
                      type="date"
                      icon={Calendar}
                      min={todayIso()}
                      value={values.loadingDate}
                      onChange={handleChange}
                      onBlur={handleBlur}
                      error={errors.loadingDate}
                      hint="Today or a later date"
                      disabled={submitting}
                    />
                    <Input
                      label={
                        <>
                          Expected delivery date <span className="req-optional">(optional)</span>
                        </>
                      }
                      name="deliveryDate"
                      type="date"
                      icon={Calendar}
                      min={values.loadingDate || todayIso()}
                      value={values.deliveryDate}
                      onChange={handleChange}
                      onBlur={handleBlur}
                      error={errors.deliveryDate}
                      hint="On or after the loading date"
                      disabled={submitting}
                    />
                  </div>

                  <Input
                    label={
                      <>
                        Sales order reference <span className="req-optional">(optional)</span>
                      </>
                    }
                    name="salesOrderRef"
                    icon={FileText}
                    placeholder="SO-2026-1182"
                    maxLength={60}
                    value={values.salesOrderRef}
                    onChange={handleChange}
                    onBlur={handleBlur}
                    error={errors.salesOrderRef}
                    disabled={submitting}
                  />
                </FormSection>

                <div className="req-form-actions">
                  <Button variant="secondary" onClick={nav.toList} disabled={submitting}>
                    Cancel
                  </Button>
                  <Button type="submit" loading={submitting}>
                    {submitting ? 'Creating…' : 'Create requirement'}
                  </Button>
                </div>
              </form>
            </Card>

            <div className="req-stack">
              <RoutePlate
                from={nameOf(values.fromLocationId, values.fromPlace)}
                to={nameOf(values.toLocationId, values.toPlace)}
                distanceKm={distance.km}
                loading={distance.loading}
                note="Distance is estimated from map coordinates until a routing service is chosen."
              />
              {distance.error && (
                <Alert tone="warning" title="Couldn’t work out the distance">
                  {distance.error}
                </Alert>
              )}
            </div>

          </div>
        )
      )}
    </div>
  );
}
