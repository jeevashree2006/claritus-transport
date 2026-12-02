/**
 * Step 1 - create a requirement. Saved to MySQL through POST /api/requirements.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Calendar, FileText, MapPin, Package, Route, Weight } from 'lucide-react';
import { Alert, Button, Card, Input, Loader, PageHeader, Select } from '../../../components/ui-kit';
import { getErrorMessage } from '../../../services/api';
import RoutePlate from '../components/RoutePlate';
import { getFieldErrors, requirementsService } from '../services/requirementsService';
import { todayIso } from '../utils/format';

/** Dropdown value for "Other location": a location not in the list, added to it when the requirement is created. */
const OTHER = 'other';

const EMPTY = {
  fromLocationId: '',
  fromPlace: '',
  toLocationId: '',
  toPlace: '',
  distanceKm: '',
  material: '',
  quantityTonnes: '',
  vehicleTypeId: '',
  loadingDate: '',
  deliveryDate: '',
  salesOrderRef: '',
};

/** Same rules as the server, so most mistakes show before submitting. */
function validate(v, needsDistance) {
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
  if (needsDistance && !(Number.isInteger(Number(v.distanceKm)) && Number(v.distanceKm) >= 1 && Number(v.distanceKm) <= 5000)) {
    e.distanceKm = 'Enter the distance in km';
  }
  if (!v.material.trim()) e.material = 'Enter the material';
  if (!(Number(v.quantityTonnes) > 0)) e.quantityTonnes = 'Enter the quantity in tonnes';
  if (!v.vehicleTypeId) e.vehicleTypeId = 'Choose a vehicle type';
  if (!v.loadingDate) e.loadingDate = 'Choose the loading date';
  if (v.deliveryDate && v.loadingDate && v.deliveryDate < v.loadingDate) {
    e.deliveryDate = 'Delivery date can’t be before the loading date';
  }
  return e;
}

const FIELD_ORDER = Object.keys(EMPTY);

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

  // Live distance preview when both locations come from the list (a new location has no map position)
  useEffect(() => {
    const { fromLocationId: from, toLocationId: to } = values;
    if (!from || !to || from === to || from === OTHER || to === OTHER) {
      setDistance({ km: null, loading: false });
      return undefined;
    }
    let cancelled = false;
    setDistance((d) => ({ ...d, loading: true }));
    requirementsService
      .distance(from, to)
      .then((data) => !cancelled && setDistance({ km: data.distanceKm, loading: false }))
      .catch(() => !cancelled && setDistance({ km: null, loading: false }));
    return () => {
      cancelled = true;
    };
  }, [values.fromLocationId, values.toLocationId]); // eslint-disable-line react-hooks/exhaustive-deps

  const locationOptions = useMemo(
    () => [
      ...(lookups?.locations || []).map((l) => ({ value: String(l.id), label: l.state ? `${l.name}, ${l.state}` : l.name })),
      { value: OTHER, label: 'Other location' },
    ],
    [lookups]
  );
  const vehicleOptions = useMemo(
    () => (lookups?.vehicleTypes || []).map((v) => ({ value: String(v.id), label: `${v.name} (up to ${v.capacityTonnes} t)` })),
    [lookups]
  );
  const nameOf = (id, typed) => (id === OTHER ? typed.trim() || undefined : lookups?.locations.find((l) => String(l.id) === id)?.name);
  // The distance is entered for a location not in the list, or a listed one without a map position.
  const bothChosen = Boolean(values.fromLocationId && values.toLocationId) && values.fromLocationId !== values.toLocationId;
  const needsDistance =
    values.fromLocationId === OTHER || values.toLocationId === OTHER || (bothChosen && !distance.loading && distance.km === null);

  const handleChange = (event) => {
    const { name, value } = event.target;
    setValues((prev) => ({ ...prev, [name]: value }));
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: undefined }));
    if (serverError) setServerError('');
  };

  const focusFirstError = (errs) => {
    const first = FIELD_ORDER.find((f) => errs[f]);
    if (first) formRef.current?.querySelector(`[name="${first}"]`)?.focus();
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const nextErrors = validate(values, needsDistance);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return focusFirstError(nextErrors);

    setSubmitting(true);
    setServerError('');
    try {
      const { fromPlace, toPlace, distanceKm, fromLocationId, toLocationId, ...rest } = values;
      const created = await requirementsService.create({
        ...rest,
        ...(fromLocationId === OTHER ? { fromPlace: fromPlace.trim() } : { fromLocationId: Number(fromLocationId) }),
        ...(toLocationId === OTHER ? { toPlace: toPlace.trim() } : { toLocationId: Number(toLocationId) }),
        ...(needsDistance ? { distanceKm: Number(distanceKm) } : {}),
        vehicleTypeId: Number(values.vehicleTypeId),
        quantityTonnes: Number(values.quantityTonnes),
      });
      nav.toDetail(created.requirementNo);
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

                <div className="req-form-grid">
                  <Select
                    label="Loading location"
                    name="fromLocationId"
                    placeholder="Choose a place"
                    options={locationOptions}
                    value={values.fromLocationId}
                    onChange={handleChange}
                    error={errors.fromLocationId}
                    disabled={submitting}
                  />
                  <Select
                    label="Destination"
                    name="toLocationId"
                    placeholder="Choose a place"
                    options={locationOptions}
                    value={values.toLocationId}
                    onChange={handleChange}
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
                        icon={MapPin}
                        placeholder="e.g. Sriperumbudur"
                        maxLength={120}
                        value={values.fromPlace}
                        onChange={handleChange}
                        error={errors.fromPlace}
                        hint="This location will be added to the list."
                        disabled={submitting}
                      />
                    ) : (
                      <span />
                    )}
                    {values.toLocationId === OTHER ? (
                      <Input
                        label="Destination name"
                        name="toPlace"
                        icon={MapPin}
                        placeholder="e.g. Tirupur"
                        maxLength={120}
                        value={values.toPlace}
                        onChange={handleChange}
                        error={errors.toPlace}
                        hint="This location will be added to the list."
                        disabled={submitting}
                      />
                    ) : (
                      <span />
                    )}
                  </div>
                )}

                {needsDistance && (
                  <Input
                    label="Distance (km)"
                    name="distanceKm"
                    type="number"
                    min="1"
                    max="5000"
                    step="1"
                    inputMode="numeric"
                    icon={Route}
                    placeholder="350"
                    value={values.distanceKm}
                    onChange={handleChange}
                    error={errors.distanceKm}
                    hint="Road distance, required for a location not in the list."
                    disabled={submitting}
                  />
                )}

                <Input
                  label="Material"
                  name="material"
                  icon={Package}
                  placeholder="Packaged FMCG goods"
                  maxLength={200}
                  value={values.material}
                  onChange={handleChange}
                  error={errors.material}
                  disabled={submitting}
                />

                <div className="req-form-grid">
                  <Input
                    label="Quantity (tonnes)"
                    name="quantityTonnes"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    icon={Weight}
                    placeholder="8"
                    value={values.quantityTonnes}
                    onChange={handleChange}
                    error={errors.quantityTonnes}
                    disabled={submitting}
                  />
                  <Select
                    label="Vehicle type"
                    name="vehicleTypeId"
                    placeholder="Choose a vehicle"
                    options={vehicleOptions}
                    value={values.vehicleTypeId}
                    onChange={handleChange}
                    error={errors.vehicleTypeId}
                    disabled={submitting}
                  />
                </div>

                <div className="req-form-grid">
                  <Input
                    label="Loading date"
                    name="loadingDate"
                    type="date"
                    icon={Calendar}
                    min={todayIso()}
                    value={values.loadingDate}
                    onChange={handleChange}
                    error={errors.loadingDate}
                    disabled={submitting}
                  />
                  <Input
                    label={
                      <>
                        Delivery date <span className="req-optional">(optional)</span>
                      </>
                    }
                    name="deliveryDate"
                    type="date"
                    icon={Calendar}
                    min={values.loadingDate || todayIso()}
                    value={values.deliveryDate}
                    onChange={handleChange}
                    error={errors.deliveryDate}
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
                  error={errors.salesOrderRef}
                  disabled={submitting}
                />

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

            <RoutePlate
              from={nameOf(values.fromLocationId, values.fromPlace)}
              to={nameOf(values.toLocationId, values.toPlace)}
              distanceKm={needsDistance ? (Number(values.distanceKm) > 0 ? Number(values.distanceKm) : null) : distance.km}
              loading={!needsDistance && distance.loading}
              note={
                needsDistance
                  ? 'Distance as entered for a location not in the list.'
                  : 'Distance is estimated from map coordinates until a routing service is chosen.'
              }
            />
          </div>
        )
      )}
    </div>
  );
}
