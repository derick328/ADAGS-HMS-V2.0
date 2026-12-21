package com.adags.modules.pharmacy.application;

import com.adags.shared.storage.MinioConfig.MinioProperties;
import io.minio.BucketExistsArgs;
import io.minio.GetPresignedObjectUrlArgs;
import io.minio.MakeBucketArgs;
import io.minio.MinioClient;
import io.minio.PutObjectArgs;
import io.minio.http.Method;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.InputStream;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

@Service
public class PrescriptionDocumentStorage {
    private static final long MAX_BYTES = 10L * 1024 * 1024;
    private static final Set<String> TYPES = Set.of("application/pdf", "image/jpeg", "image/png");
    private final MinioClient client;
    private final MinioProperties properties;

    public PrescriptionDocumentStorage(MinioClient client, MinioProperties properties) {
        this.client = client;
        this.properties = properties;
    }

    public String upload(MultipartFile file) {
        if (file.isEmpty() || file.getSize() > MAX_BYTES || !TYPES.contains(file.getContentType()))
            throw new IllegalArgumentException("Upload a PDF, JPEG or PNG no larger than 10 MB.");
        try (InputStream check = file.getInputStream()) {
            byte[] signature = check.readNBytes(8);
            boolean valid = switch (file.getContentType()) {
                case "application/pdf" -> starts(signature, new byte[] {'%', 'P', 'D', 'F', '-'});
                case "image/jpeg" -> starts(signature, new byte[] {(byte) 0xff, (byte) 0xd8, (byte) 0xff});
                case "image/png" -> starts(signature, new byte[] {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'});
                default -> false;
            };
            if (!valid) throw new IllegalArgumentException("The file content does not match its type.");
            String bucket = properties.getPrescriptionDocumentBucket();
            if (!client.bucketExists(BucketExistsArgs.builder().bucket(bucket).build()))
                client.makeBucket(MakeBucketArgs.builder().bucket(bucket).build());
            String key = UUID.randomUUID().toString();
            try (InputStream content = file.getInputStream()) {
                client.putObject(PutObjectArgs.builder().bucket(bucket).object(key)
                        .stream(content, file.getSize(), -1).contentType(file.getContentType()).build());
            }
            return key;
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalStateException("Could not store the prescription document.", e);
        }
    }

    public String viewUrl(String key) {
        try {
            MinioClient signer = properties.getPublicEndpoint() == null || properties.getPublicEndpoint().isBlank()
                    ? client : MinioClient.builder().endpoint(properties.getPublicEndpoint())
                    .credentials(properties.getAccessKey(), properties.getSecretKey()).region("us-east-1").build();
            return signer.getPresignedObjectUrl(GetPresignedObjectUrlArgs.builder().method(Method.GET)
                    .bucket(properties.getPrescriptionDocumentBucket()).object(key)
                    .expiry(15, TimeUnit.MINUTES).build());
        } catch (Exception e) {
            throw new IllegalStateException("Could not open the prescription document.", e);
        }
    }

    private static boolean starts(byte[] data, byte[] prefix) {
        if (data.length < prefix.length) return false;
        for (int i = 0; i < prefix.length; i++) if (data[i] != prefix[i]) return false;
        return true;
    }
}
