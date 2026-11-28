import type { FastifyPluginAsync } from 'fastify';
import type { ReportService } from '../../services/report-service';

export function reportRoutes(reports: ReportService): FastifyPluginAsync {
  return async (app) => {
    /** Active items at or below `min_stock_threshold`, with 7-day consumption velocity. */
    app.get('/reports/low-stock', async () => reports.lowStock());
  };
}
