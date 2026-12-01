import JSZip from 'jszip';
import { formatFileStamp, getVideoFileExtension } from './format';
import { generateWalkthroughMarkdown } from './markdown';
import type { AnnotationRecord, SessionRecord } from './types';

export interface ExportBundleResult {
  zipBlob: Blob;
  zipFilename: string;
  folderName: string;
  markdown: string;
  videoFilename: string;
}

export async function buildExportBundle(
  session: SessionRecord,
  annotations: AnnotationRecord[],
  videoBlob: Blob | null,
): Promise<ExportBundleResult> {
  const stamp = formatFileStamp(session.startedAtMs);
  const folderName = `pathmark-${stamp}`;
  const zipFilename = `${folderName}.zip`;
  const videoFilename = `recording.${getVideoFileExtension(session.mimeType)}`;
  const markdown = generateWalkthroughMarkdown(session, annotations);

  const zip = new JSZip();
  const root = zip.folder(folderName);
  if (!root) {
    throw new Error('Failed to create ZIP root folder');
  }

  root.file('report.md', markdown);

  if (videoBlob && videoBlob.size > 0) {
    root.file(videoFilename, videoBlob, { compression: 'STORE' });
  }

  const screenshotsDir = root.folder('screenshots');
  if (screenshotsDir) {
    const sorted = [...annotations].sort((a, b) => a.elapsedMs - b.elapsedMs || a.index - b.index);
    for (const ann of sorted) {
      screenshotsDir.file(ann.screenshotFilename, ann.screenshotBlob, {
        compression: 'STORE',
      });
    }
  }

  const zipBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    zipBlob,
    zipFilename,
    folderName,
    markdown,
    videoFilename,
  };
}
