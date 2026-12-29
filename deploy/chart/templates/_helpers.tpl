{{/* What every pod has in common: the "restricted" profile, and a disk that is read-only except /tmp. */}}
{{- define "kshop.pod" -}}
automountServiceAccountToken: false
# Kubernetes would add variables such as CATALOG_PORT for every Service.
enableServiceLinks: false
securityContext:
  runAsNonRoot: true
  runAsUser: 1000
  seccompProfile: { type: RuntimeDefault }
volumes:
  - name: tmp
    emptyDir: { sizeLimit: 64Mi }
{{- end }}

{{- define "kshop.container" -}}
securityContext:
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities: { drop: [ALL] }
volumeMounts:
  - { name: tmp, mountPath: /tmp }
{{- end }}

{{/* Variables from the "env" of the values. */}}
{{- define "kshop.env" -}}
{{- range $name, $value := . }}
- { name: {{ $name }}, value: {{ $value | quote }} }
{{- end }}
{{- end }}

{{/* Where the messages go, and how long to wait before a new try (docs/specs/02-messages.md). The
operator of RabbitMQ writes the Secret. */}}
{{- define "kshop.rabbitmqEnv" -}}
- name: RABBITMQ_URL
  valueFrom:
    secretKeyRef: { name: rabbitmq-default-user, key: connection_string }
- { name: RETRY_MIN_MS, value: '10000' }
- { name: RETRY_MAX_MS, value: '60000' }
{{- end }}

{{/* The Service that Strimzi creates (templates/kafka.yaml). */}}
{{- define "kshop.kafkaEnv" -}}
- { name: KAFKA_BROKER, value: 'kafka-kafka-bootstrap:9092' }
{{- end }}

{{/* How to reach Keycloak: the first address is for the browser, the second for the gateway. */}}
{{- define "kshop.keycloakEnv" -}}
- { name: SHOP_URL, value: 'https://{{ .Values.hostname }}' }
- { name: KEYCLOAK_URL, value: 'https://{{ .Values.authHostname }}/realms/kshop' }
- { name: KEYCLOAK_INTERNAL_URL, value: http://keycloak:8080/realms/kshop }
- name: KEYCLOAK_CLIENT_SECRET
  valueFrom:
    secretKeyRef: { name: keycloak, key: CLIENT_SECRET }
{{- end }}

{{/* The address of the bucket. The key comes from the Secret s3-<name> (templates/secrets.yaml). */}}
{{- define "kshop.s3Env" -}}
- { name: S3_ENDPOINT, value: {{ required "s3Endpoint is required" .Values.s3Endpoint | quote }} }
- { name: S3_BUCKET, value: kshop-images }
{{- end }}

{{/* The address of the service's own database, with the password that CloudNativePG generated. */}}
{{- define "kshop.databaseEnv" -}}
{{- $name := index . 0 }}{{ $service := index . 1 -}}
- name: DATABASE_PASSWORD
  valueFrom:
    secretKeyRef: { name: {{ $name }}-password, key: password }
- name: {{ $service.database }}
  value: postgresql://{{ $name }}:$(DATABASE_PASSWORD)@postgres-rw:5432/{{ $name }}
{{- end }}
