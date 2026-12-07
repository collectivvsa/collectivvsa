import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';

export function FeedLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <Card>
      <p role="alert" className="text-sm mb-3">
        {t('feed.loadError')}
      </p>
      <Button variant="secondary" onClick={onRetry}>
        {t('feed.retry')}
      </Button>
    </Card>
  );
}
