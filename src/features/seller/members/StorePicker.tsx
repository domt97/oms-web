import { MEMBER_STORES_MAX } from '../../../domain/members';
import { plural } from '../../../shared/lib/format';
import { Button, Checkbox, ErrorBox, Loading } from '../../../shared/ui/ui';
import { useMerchant } from '../membership';

/** Chooses among the stores the user holds. Chosen stores that are not loaded (50 a page) stay chosen, and are counted. */
export function StorePicker({ value, onChange }: { value: string[]; onChange: (storeIds: string[]) => void }) {
  const { stores } = useMerchant();
  const unseen = value.filter((id) => !stores.items.some((s) => s.id === id)).length;
  return (
    <fieldset className="store-picker">
      <legend>
        Stores <span className="small muted">· {value.length} chosen, at most {MEMBER_STORES_MAX}</span>
      </legend>
      {!stores.loaded && !stores.error && <Loading />}
      {stores.loaded && stores.items.length === 0 && <span className="small muted">This merchant has no stores yet.</span>}
      {stores.items.map((s) => (
        <Checkbox key={s.id} label={`${s.name} (${s.code})`} checked={value.includes(s.id)} onChange={(on) => onChange(on ? [...value, s.id] : value.filter((id) => id !== s.id))} />
      ))}
      {unseen > 0 && <span className="small muted">and {plural(unseen, 'store')} not shown here: they stay chosen.</span>}
      <ErrorBox error={stores.error} title="Could not load the stores" />
      {(stores.hasMore || stores.error) && (
        <div>
          <Button size="sm" loading={stores.loading} onClick={stores.hasMore ? stores.loadMore : stores.reload}>
            {stores.hasMore ? 'Show more stores' : 'Try again'}
          </Button>
        </div>
      )}
    </fieldset>
  );
}
