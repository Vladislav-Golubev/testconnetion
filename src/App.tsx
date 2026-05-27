import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Download,
  Gauge,
  Globe2,
  History,
  Loader2,
  RefreshCw,
  Router,
  Settings2,
  ShieldCheck,
  Signal,
  WifiOff,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type EndpointResult = {
  name: string;
  url: string;
  latency: number | null;
  status: "ok" | "slow" | "down";
};

type CheckRun = {
  id: number;
  time: string;
  score: number;
  summary: string;
};

type BrowserConnection = Navigator & {
  connection?: {
    downlink?: number;
    effectiveType?: string;
    rtt?: number;
    saveData?: boolean;
  };
};

const endpoints = [
  {
    name: "Cloudflare",
    url: "https://www.cloudflare.com/cdn-cgi/trace",
  },
  {
    name: "Google",
    url: "https://www.google.com/generate_204",
  },
  {
    name: "jsDelivr CDN",
    url: "https://cdn.jsdelivr.net/npm/@radix-ui/react-slot/package.json",
  },
];

const speedSampleUrl = "https://speed.cloudflare.com/__down?bytes=500000";

function timeoutSignal(ms: number) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), ms);
  return { controller, timeoutId };
}

async function checkEndpoint(endpoint: (typeof endpoints)[number]) {
  const started = performance.now();
  const { controller, timeoutId } = timeoutSignal(5000);

  try {
    await fetch(`${endpoint.url}?cacheBust=${Date.now()}`, {
      cache: "no-store",
      mode: "no-cors",
      signal: controller.signal,
    });

    const latency = Math.round(performance.now() - started);
    return {
      ...endpoint,
      latency,
      status: latency > 1200 ? "slow" : "ok",
    } satisfies EndpointResult;
  } catch {
    return {
      ...endpoint,
      latency: null,
      status: "down",
    } satisfies EndpointResult;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function measureDownloadMbps() {
  const { controller, timeoutId } = timeoutSignal(8000);
  const started = performance.now();

  try {
    const response = await fetch(`${speedSampleUrl}&cacheBust=${Date.now()}`, {
      cache: "no-store",
      signal: controller.signal,
    });
    const blob = await response.blob();
    const seconds = (performance.now() - started) / 1000;
    return Number(((blob.size * 8) / seconds / 1_000_000).toFixed(1));
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

function getConnectionInfo() {
  return (navigator as BrowserConnection).connection;
}

function formatLatency(value: number | null) {
  return value === null ? "нет ответа" : `${value} мс`;
}

function getStatusLabel(result: EndpointResult) {
  if (result.status === "ok") return "доступен";
  if (result.status === "slow") return "медленно";
  return "недоступен";
}

function getScore(results: EndpointResult[], speedMbps: number | null) {
  if (!navigator.onLine) return 0;

  const endpointScore =
    results.reduce((sum, item) => {
      if (item.status === "ok") return sum + 25;
      if (item.status === "slow") return sum + 12;
      return sum;
    }, 0) / Math.max(results.length, 1);

  const speedScore =
    speedMbps === null ? 12 : Math.min(25, Math.round(speedMbps * 2.5));

  return Math.min(100, Math.round(endpointScore * 3 + speedScore));
}

function getSummary(score: number) {
  if (score >= 85) return "Соединение стабильное";
  if (score >= 55) return "Соединение работает, но есть задержки";
  if (score > 0) return "Соединение нестабильное";
  return "Интернет недоступен";
}

function MetricCard({
  icon: Icon,
  label,
  value,
  detail,
}: {
  icon: typeof Activity;
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <Card className="min-w-0 max-w-full">
      <CardContent className="flex min-h-32 items-start justify-between gap-4 p-5">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-3 break-words text-2xl font-semibold tracking-normal [overflow-wrap:anywhere]">
            {value}
          </p>
          <p className="mt-2 break-words text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
            {detail}
          </p>
        </div>
        <div className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-md bg-secondary text-primary sm:flex">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
      </CardContent>
    </Card>
  );
}

function App() {
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [isChecking, setIsChecking] = useState(false);
  const [autoCheck, setAutoCheck] = useState(true);
  const [endpointResults, setEndpointResults] = useState<EndpointResult[]>([]);
  const [downloadMbps, setDownloadMbps] = useState<number | null>(null);
  const [lastChecked, setLastChecked] = useState<string>("еще не запускалось");
  const [history, setHistory] = useState<CheckRun[]>([]);

  const connectionInfo = getConnectionInfo();
  const averageLatency = useMemo(() => {
    const values = endpointResults
      .map((item) => item.latency)
      .filter((value): value is number => value !== null);

    if (!values.length) return null;
    return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
  }, [endpointResults]);

  const score = getScore(endpointResults, downloadMbps);
  const summary = getSummary(score);
  const failedCount = endpointResults.filter((item) => item.status === "down").length;

  const runCheck = useCallback(async () => {
    setIsChecking(true);
    setIsOnline(navigator.onLine);

    const [results, speed] = await Promise.all([
      Promise.all(endpoints.map(checkEndpoint)),
      measureDownloadMbps(),
    ]);

    const nextScore = getScore(results, speed);
    const checkedAt = new Intl.DateTimeFormat("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date());

    setEndpointResults(results);
    setDownloadMbps(speed);
    setLastChecked(checkedAt);
    setHistory((current) =>
      [
        {
          id: Date.now(),
          time: checkedAt,
          score: nextScore,
          summary: getSummary(nextScore),
        },
        ...current,
      ].slice(0, 6),
    );
    setIsChecking(false);
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    runCheck();

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [runCheck]);

  useEffect(() => {
    if (!autoCheck) return undefined;
    const intervalId = window.setInterval(runCheck, 30000);
    return () => window.clearInterval(intervalId);
  }, [autoCheck, runCheck]);

  return (
    <main className="min-h-dvh">
      <section className="border-b bg-card">
        <div className="container grid gap-6 py-8 lg:grid-cols-[1fr_360px] lg:items-center">
          <div className="max-w-3xl min-w-0">
            <Badge variant={isOnline ? "success" : "destructive"}>
              {isOnline ? "Браузер в сети" : "Браузер офлайн"}
            </Badge>
            <h1 className="mt-5 text-3xl font-semibold tracking-normal sm:text-4xl">
              Проверка интернет-соединения
            </h1>
            <p className="mt-4 max-w-2xl break-words text-base leading-relaxed text-muted-foreground [overflow-wrap:anywhere] sm:text-lg">
              Панель показывает доступность сети, задержку до контрольных узлов,
              примерную скорость загрузки и признаки экономии трафика.
            </p>
          </div>

          <Card className="min-w-0 lg:w-[360px] lg:justify-self-end">
            <CardContent className="p-5">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm text-muted-foreground">Итоговая оценка</p>
                  <p className="mt-2 text-4xl font-semibold tracking-normal">
                    {score}
                    <span className="text-lg text-muted-foreground">/100</span>
                  </p>
                </div>
                <div className="hidden h-14 w-14 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground sm:flex">
                  {score > 0 ? (
                    <Signal className="h-7 w-7" aria-hidden="true" />
                  ) : (
                    <WifiOff className="h-7 w-7" aria-hidden="true" />
                  )}
                </div>
              </div>
              <Progress className="mt-5" value={score} aria-label="Оценка соединения" />
              <p className="mt-3 text-sm text-muted-foreground">{summary}</p>
            </CardContent>
          </Card>
        </div>
      </section>

      <section className="container py-6 sm:py-8">
        <div className="mb-6 flex min-w-0 flex-col gap-4 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-md bg-secondary text-primary">
              <Settings2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="break-words font-medium [overflow-wrap:anywhere]">
                Последняя проверка: {lastChecked}
              </p>
              <p className="text-sm text-muted-foreground">
                Автопроверка выполняется каждые 30 секунд.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
              <Switch
                checked={autoCheck}
                onCheckedChange={setAutoCheck}
                aria-label="Включить автоматическую проверку"
              />
              Авто
            </label>
            <Button onClick={runCheck} disabled={isChecking}>
              {isChecking ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
              )}
              Проверить
            </Button>
          </div>
        </div>

        <div className="grid min-w-0 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            icon={Clock3}
            label="Средняя задержка"
            value={formatLatency(averageLatency)}
            detail="Среднее время ответа по доступным контрольным узлам."
          />
          <MetricCard
            icon={Download}
            label="Загрузка"
            value={downloadMbps === null ? "нет данных" : `${downloadMbps} Мбит/с`}
            detail="Оценка по контрольному файлу."
          />
          <MetricCard
            icon={Globe2}
            label="Контрольные узлы"
            value={`${endpoints.length - failedCount}/${endpoints.length}`}
            detail="Ответившие внешние сервисы."
          />
          <MetricCard
            icon={Router}
            label="Тип сети"
            value={connectionInfo?.effectiveType?.toUpperCase() ?? "неизвестно"}
            detail={connectionInfo?.saveData ? "Экономия трафика включена." : "Данные браузера."}
          />
        </div>

        <Tabs defaultValue="diagnostics" className="mt-6">
          <TabsList className="grid w-full grid-cols-3 sm:w-auto">
            <TabsTrigger value="diagnostics">Диагностика</TabsTrigger>
            <TabsTrigger value="details">Детали</TabsTrigger>
            <TabsTrigger value="history">Журнал</TabsTrigger>
          </TabsList>

          <TabsContent value="diagnostics">
            <div className="grid min-w-0 gap-6 lg:grid-cols-[1fr_360px]">
              <Card className="min-w-0">
                <CardHeader>
                  <CardTitle>Контрольные запросы</CardTitle>
                  <CardDescription>
                    Несколько независимых точек помогают отличить локальный сбой
                    от проблемы конкретного сайта.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {endpointResults.length === 0 ? (
                    <div className="flex min-h-32 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
                      Проверка запускается...
                    </div>
                  ) : (
                    endpointResults.map((item) => (
                      <div
                        key={item.name}
                        className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="flex items-start gap-3">
                          <div className="mt-0.5 flex h-9 w-9 items-center justify-center rounded-md bg-secondary text-primary">
                            {item.status === "down" ? (
                              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                            )}
                          </div>
                          <div>
                            <p className="font-medium">{item.name}</p>
                            <p className="break-all text-sm text-muted-foreground">
                              {item.url}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 sm:justify-end">
                          <Badge
                            variant={
                              item.status === "ok"
                                ? "success"
                                : item.status === "slow"
                                  ? "warning"
                                  : "destructive"
                            }
                          >
                            {getStatusLabel(item)}
                          </Badge>
                          <span className="min-w-20 text-right text-sm font-medium">
                            {formatLatency(item.latency)}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>

              <div className="space-y-6">
                <Alert
                  variant={
                    score >= 55 ? (score >= 85 ? "success" : "default") : "destructive"
                  }
                >
                  {score >= 55 ? (
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  )}
                  <AlertTitle>{summary}</AlertTitle>
                  <AlertDescription>
                    {score >= 85
                      ? "Задержка и доступность выглядят нормально. Можно продолжать работу."
                      : score >= 55
                        ? "Соединение есть, но возможны задержки при видеозвонках, загрузках и синхронизации."
                        : "Проверьте Wi-Fi, кабель, VPN, прокси или перезапустите роутер."}
                  </AlertDescription>
                </Alert>

                <Card>
                  <CardHeader>
                    <CardTitle>Что проверить</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4 text-sm leading-relaxed">
                    <div>
                      <p className="font-medium">Если все узлы недоступны</p>
                      <p className="text-muted-foreground">
                        Проверьте подключение устройства, роутер и оплату у
                        провайдера.
                      </p>
                    </div>
                    <Separator />
                    <div>
                      <p className="font-medium">Если недоступен один узел</p>
                      <p className="text-muted-foreground">
                        Вероятнее всего проблема на стороне конкретного сервиса
                        или маршрута.
                      </p>
                    </div>
                    <Separator />
                    <div>
                      <p className="font-medium">Если высокая задержка</p>
                      <p className="text-muted-foreground">
                        Отключите VPN, остановите фоновые загрузки и проверьте
                        качество Wi-Fi сигнала.
                      </p>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="details">
            <Card>
              <CardHeader>
                <CardTitle>Параметры браузера</CardTitle>
                <CardDescription>
                  Некоторые значения доступны только в браузерах, которые
                  поддерживают Network Information API.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <MetricCard
                    icon={Activity}
                    label="Состояние"
                    value={isOnline ? "Online" : "Offline"}
                    detail="Статус подключения браузера."
                  />
                  <MetricCard
                    icon={Gauge}
                    label="Оценка downlink"
                    value={
                      connectionInfo?.downlink
                        ? `${connectionInfo.downlink} Мбит/с`
                        : "нет данных"
                    }
                    detail="Оценка браузера."
                  />
                  <MetricCard
                    icon={Clock3}
                    label="RTT браузера"
                    value={connectionInfo?.rtt ? `${connectionInfo.rtt} мс` : "нет данных"}
                    detail="Round-trip time по данным браузера."
                  />
                  <MetricCard
                    icon={Download}
                    label="Экономия трафика"
                    value={connectionInfo?.saveData ? "включена" : "выключена"}
                    detail="Может снижать качество медиа и частоту загрузок."
                  />
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="history">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <History className="h-5 w-5" aria-hidden="true" />
                  Последние проверки
                </CardTitle>
                <CardDescription>
                  Журнал хранится только до перезагрузки страницы.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {history.length === 0 ? (
                  <div className="flex min-h-28 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
                    Записей пока нет.
                  </div>
                ) : (
                  history.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-4 rounded-lg border p-4"
                    >
                      <div>
                        <p className="font-medium">{item.time}</p>
                        <p className="text-sm text-muted-foreground">{item.summary}</p>
                      </div>
                      <Badge variant={item.score >= 85 ? "success" : item.score >= 55 ? "warning" : "destructive"}>
                        {item.score}/100
                      </Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </section>
    </main>
  );
}

export default App;
