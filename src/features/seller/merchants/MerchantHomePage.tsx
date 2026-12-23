import { useAsync } from '../../../shared/lib/async';
import { formatDateTime } from '../../../shared/lib/format';
import { Link } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { Badge, Button, ButtonLink, Card, Empty, ErrorBox, IdChip, Loading, PageHeader } from '../../../shared/ui/ui';
import { useAccess } from '../access';
import { useMerchant } from '../membership';
import { storeBase } from '../paths';
import { StoreStatusBadge } from '../stores/storeShared';

export function MerchantHomePage({ merchantId }: { merchantId: string }) {
  const { merchants } = useServices();
  const merchant = useAsync(() => merchants.get(merchantId), [merchants, merchantId]);
  const { stores } = useMerchant();
  const mayCreate = useAccess()('createStore');

  if (merchant.loading && !merchant.data) return <Loading />;
  if (merchant.error)
    return (
      <div className="stack">
        <ErrorBox error={merchant.error} title="Could not open the merchant" />
        <div>
          <ButtonLink to="/seller/merchants">Choose another merchant</ButtonLink>
        </div>
      </div>
    );
  const m = merchant.data!;

  return (
    <>
      <PageHeader
        title={m.name}
        sub={
          <span className="row">
            <span className="mono">{m.code}</span>
            <Badge tone={m.status === 'ACTIVE' ? 'ok' : 'danger'}>{m.status === 'ACTIVE' ? 'Active' : 'Suspended'}</Badge>
            <IdChip id={m.id} />
            <span className="small">Registered {formatDateTime(m.createdAt)}</span>
          </span>
        }
        actions={
          mayCreate === 'yes' && (
            <ButtonLink to={`/seller/m/${merchantId}/stores/new`} variant="primary">
              + New store
            </ButtonLink>
          )
        }
      />
      <Card title="Stores" pad={false}>
        {stores.error && (
          <div className="card-body stack">
            <ErrorBox error={stores.error} title={stores.error.isNotFound ? 'You are not a member of this merchant' : 'Could not load your stores'} />
            {!stores.error.isNotFound && (
              <div>
                <Button onClick={stores.reload}>Try again</Button>
              </div>
            )}
          </div>
        )}
        {!stores.loaded && !stores.error && <Loading />}
        {stores.loaded && stores.items.length === 0 && (
          <Empty>
            {mayCreate === 'yes' ? (
              <>
                No stores yet. <Link to={`/seller/m/${merchantId}/stores/new`}>Create your first store</Link>.
              </>
            ) : (
              `You have no stores here yet.${mayCreate === 'no' ? ' The owner gives them to you.' : ''}`
            )}
          </Empty>
        )}
        {stores.items.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Status</th>
                  <th>ID</th>
                </tr>
              </thead>
              <tbody>
                {stores.items.map((s) => (
                  <tr key={s.id}>
                    <td className="mono">{s.code}</td>
                    <td>
                      <Link to={storeBase(merchantId, s.id)}>{s.name}</Link>
                    </td>
                    <td>
                      <StoreStatusBadge status={s.status} />
                    </td>
                    <td>
                      <IdChip id={s.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {stores.hasMore && (
          <div className="card-body">
            <Button onClick={stores.loadMore} loading={stores.loading}>
              Show more
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}
