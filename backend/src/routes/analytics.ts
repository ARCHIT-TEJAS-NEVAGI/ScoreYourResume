import { Router } from 'express';
import type { Config } from '../config.js';
import type { MongoStore } from '../db/mongo.js';
import { createAuthMiddleware, type AuthenticatedRequest } from '../middleware/auth.js';
import { isDemoUser } from '../utils/demo.js';

export function createAnalyticsRouter(config: Config, store: MongoStore): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(config, store);

  router.get('/summary', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      if (isDemoUser(req.user)) {
        res.json({
          success: true,
          analytics: {
            uploadedResumes: 0,
            generatedResumes: 0,
            totalRuns: 0,
            completedRuns: 0,
            failedRuns: 0,
            averageAtsScore: 0,
            bestAtsScore: 0,
            averageScoreLift: 0,
            averageProcessingSeconds: 0,
            totalTokens: 0,
            totalEstimatedCostUsd: 0,
            templateCounts: {},
          },
        });
        return;
      }

      const userId = req.user!._id!;
      const [resumesCount, generatedDocs, historyDocs] = await Promise.all([
        store.resumes.countDocuments({ userId }),
        store.generatedResumes
          .find({ userId })
          .sort({ generatedAt: -1 })
          .limit(100)
          .toArray(),
        store.generationHistory
          .find({ userId })
          .sort({ createdAt: -1 })
          .limit(100)
          .toArray(),
      ]);

      const completed = historyDocs.filter((h) => h.status === 'completed');
      const avgScore =
        generatedDocs.length > 0
          ? Math.round(
              generatedDocs.reduce((sum, d) => sum + (d.atsScore || 0), 0) / generatedDocs.length,
            )
          : 0;
      const bestScore =
        generatedDocs.length > 0
          ? Math.max(...generatedDocs.map((d) => d.atsScore || 0))
          : 0;
      const avgDurationMs =
        completed.length > 0
          ? Math.round(
              completed.reduce((sum, h) => sum + (h.processingTime || 0), 0) / completed.length,
            )
          : 0;
      const totalTokens = historyDocs.reduce(
        (sum, h) => sum + (h.tokensUsed?.total || 0),
        0,
      );
      const totalEstimatedCostUsd = Number(
        historyDocs
          .reduce((sum, h) => sum + (h.tokensUsed?.estimatedCostUsd || 0), 0)
          .toFixed(4),
      );

      const improvedDocs = generatedDocs.filter((d) => typeof d.previousAtsScore === 'number');
      const avgScoreLift =
        improvedDocs.length > 0
          ? Math.round(
              improvedDocs.reduce(
                (sum, d) => sum + ((d.atsScore || 0) - (d.previousAtsScore || 0)),
                0,
              ) / improvedDocs.length,
            )
          : 0;

      const templateCounts: Record<string, number> = {};
      for (const doc of generatedDocs) {
        const tpl = doc.template || 'classic';
        templateCounts[tpl] = (templateCounts[tpl] || 0) + 1;
      }

      res.json({
        success: true,
        analytics: {
          uploadedResumes: resumesCount,
          generatedResumes: generatedDocs.length,
          totalRuns: historyDocs.length,
          completedRuns: completed.length,
          failedRuns: historyDocs.filter((h) => h.status === 'failed').length,
          averageAtsScore: avgScore,
          bestAtsScore: bestScore,
          averageScoreLift: avgScoreLift,
          averageProcessingSeconds: Number((avgDurationMs / 1000).toFixed(1)),
          totalTokens,
          totalEstimatedCostUsd,
          templateCounts,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
