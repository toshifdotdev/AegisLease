{{- define "aegislease.labels" -}}
app.kubernetes.io/name: aegislease
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "aegislease.secretName" -}}
{{- if .Values.credentials.createSecret -}}
{{ .Release.Name }}-secrets
{{- else -}}
{{ .Values.credentials.existingSecret }}
{{- end -}}
{{- end -}}

{{- define "aegislease.apiFullname" -}}
{{ .Release.Name }}-api
{{- end -}}

{{- define "aegislease.webFullname" -}}
{{ .Release.Name }}-web
{{- end -}}
