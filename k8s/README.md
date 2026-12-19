# Kubernetes deployment (local cluster: kind / k3d / minikube)

The app is delivered as plain manifests in this directory, intended for a
**local kind** cluster (or any K8s cluster with a storage class that can bind a
`ReadWriteOnce` PVC — kind's default `local-path` works).

## Layout

| File | Contents |
| --- | --- |
| `00-namespace.yaml` | `file-server` namespace + Secret + ConfigMap |
| `10-localstack.yaml` | LocalStack (S3-compatible object store), PVC, Service |
| `20-app.yaml` | file-server Deployment (2 replicas, RollingUpdate, probes, PDB) + Service |
| `30-hpa.yaml` | HorizontalPodAutoscaler (CPU 70% / memory 80%, 1–6 replicas) |

## Deploy to kind

```bash
# 1. create a local cluster
kind create cluster --name file-server

# 2. build + load image
docker build -t file-server:latest .
kind load docker-image file-server:latest

# 3. apply
kubectl apply -f k8s/

# 4. wait for rollout
kubectl -n file-server rollout status deployment/file-server

# 5. port-forward for smoke tests
kubectl -n file-server port-forward svc/file-server 3000:80
```

## Verify

```bash
kubectl -n file-server get pods,svc,hpa
curl -s http://localhost:3000/health
```

## Load test against the cluster

With the port-forward above active (or via ingress):

```bash
# k6 sustained download load
k6 run -e BASE_URL=http://localhost:3000 -e K6_FILE_ID=<uuid> -e RPS=100 -e DURATION=20s bench/k6/scenario.js

# autocannon full scenarios (health/download/upload/variant)
BENCH_URL=http://localhost:3000 BENCH_KEY=fs_... BENCH_FILE_ID=<uuid> node bench/run-bench.js
```

## Autoscaling behaviour

- HPA targets: CPU ≥ 70% average / memory ≥ 80% average → scale 1..6.
- PDB `minAvailable: 1` allows draining one pod during updates.

## Storage

- App pods are **stateless**; all file bytes live in the in-cluster LocalStack
  (S3-compatible) — the only stateful component besides Postgres/Redis.
- Database: managed Postgres (RDS/Aurora) or the official operator in the cluster; Redis: managed or `redis-cache`.
- For production, replace LocalStack with AWS S3 / GCS / AzBlob and bump resource limits; the app picks the backend via `STORAGE_BACKEND=s3` + `S3_*` env.
