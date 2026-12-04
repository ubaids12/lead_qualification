import { CompletedPart, uploadApi, UploadFileType, UploadedFileRecord } from '../api/UploadApi';

export interface DirectUploadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
}

function putBlobWithProgress(
  url: string,
  blob: Blob,
  contentType: string | undefined,
  onProgress: (loaded: number) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);
    if (contentType) {
      xhr.setRequestHeader('Content-Type', contentType);
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(event.loaded);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const etag = xhr.getResponseHeader('ETag') ?? '';
        resolve(etag.replace(/"/g, ''));
      } else {
        reject(new Error(`Storage upload failed with HTTP ${xhr.status}`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading directly to object storage'));
    };

    xhr.send(blob);
  });
}

export async function uploadFileDirectly(
  campaignId: string,
  fileType: UploadFileType,
  file: File,
  onProgress: (progress: DirectUploadProgress) => void,
): Promise<UploadedFileRecord> {
  const contentType =
    file.type || (fileType === 'LEADS_CSV' ? 'text/csv' : 'application/pdf');

  const init = await uploadApi.init(campaignId, {
    fileType,
    filename: file.name,
    contentType,
    sizeBytes: file.size,
  });

  try {
    if (!init.isMultipart) {
      if (!init.uploadUrl) {
        throw new Error('Missing presigned upload URL');
      }

      await putBlobWithProgress(init.uploadUrl, file, contentType, (loaded) => {
        onProgress({
          loadedBytes: loaded,
          totalBytes: file.size,
          percent: Math.min(100, Math.round((loaded / file.size) * 100)),
        });
      });

      return await uploadApi.complete(campaignId, init.file.id);
    }

    const parts = init.parts ?? [];
    const chunkSize = init.chunkSizeBytes ?? 5 * 1024 * 1024;
    const concurrency = Math.max(1, init.concurrency);
    const partLoaded = new Array<number>(parts.length).fill(0);
    const completedParts: CompletedPart[] = new Array<CompletedPart>(parts.length);

    const reportTotalProgress = () => {
      const loaded = partLoaded.reduce((sum, val) => sum + val, 0);
      onProgress({
        loadedBytes: loaded,
        totalBytes: file.size,
        percent: Math.min(100, Math.round((loaded / file.size) * 100)),
      });
    };

    let nextIndex = 0;
    const runWorker = async () => {
      while (nextIndex < parts.length) {
        const current = nextIndex++;
        const part = parts[current];
        const start = (part.partNumber - 1) * chunkSize;
        const end = Math.min(file.size, start + chunkSize);
        const chunk = file.slice(start, end);

        const etag = await putBlobWithProgress(part.url, chunk, undefined, (loaded) => {
          partLoaded[current] = loaded;
          reportTotalProgress();
        });

        if (!etag) {
          throw new Error(
            `Missing ETag header for part ${part.partNumber} (check bucket CORS ExposeHeaders)`,
          );
        }

        partLoaded[current] = chunk.size;
        reportTotalProgress();
        completedParts[current] = { partNumber: part.partNumber, etag };
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, parts.length) }, () => runWorker());
    await Promise.all(workers);

    return await uploadApi.complete(campaignId, init.file.id, completedParts);
  } catch (error) {
    await uploadApi.abort(campaignId, init.file.id).catch(() => undefined);
    throw error;
  }
}
