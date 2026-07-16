# Test SRE Copilot Agent on Windows PowerShell
Write-Host "🧪 Testing SRE Copilot Agent Endpoint..." -ForegroundColor Cyan

# Create request body
$body = @{
    task = "Why is the payment service responding slowly?"
    customerId = "acme-corp"
} | ConvertTo-Json

try {
    # Send request
    $response = Invoke-WebRequest `
        -Uri "http://localhost:3000/api/agent/investigate" `
        -Method POST `
        -Headers @{"Content-Type" = "application/json"} `
        -Body $body `
        -ErrorAction Stop

    # Parse and display response
    $result = $response.Content | ConvertFrom-Json
    
    Write-Host "`n✅ Agent Response Received!" -ForegroundColor Green
    Write-Host "Task ID: $($result.taskId)" -ForegroundColor Yellow
    Write-Host "Request ID: $($result.requestId)" -ForegroundColor Yellow
    Write-Host "Total Tokens: $($result.totalTokens)" -ForegroundColor Yellow
    Write-Host "Estimated Cost: `$$($result.estimatedCostUSD)" -ForegroundColor Yellow
    Write-Host "Iterations: $($result.iterations)" -ForegroundColor Yellow
    Write-Host "`nAgent Answer:" -ForegroundColor Cyan
    Write-Host $result.answer
    
} catch {
    Write-Host "❌ Error: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "Status Code: $($_.Exception.Response.StatusCode.value__)" -ForegroundColor Red
}

Write-Host "`n📊 Testing Dashboard Import..." -ForegroundColor Cyan

try {
    $dashboardResponse = Invoke-WebRequest `
        -Uri "http://localhost:3000/api/dashboard/auto-setup" `
        -Method POST `
        -ErrorAction Stop
    
    $dashResult = $dashboardResponse.Content | ConvertFrom-Json
    
    Write-Host "`n✅ Dashboard Imported Successfully!" -ForegroundColor Green
    Write-Host "Dashboard UID: $($dashResult.dashboard.uid)" -ForegroundColor Yellow
    Write-Host "Dashboard URL: $($dashResult.dashboard.url)" -ForegroundColor Yellow
    Write-Host "Panel Count: $($dashResult.dashboard.panels)" -ForegroundColor Yellow
    
} catch {
    Write-Host "❌ Error: $($_.Exception.Message)" -ForegroundColor Red
}

Write-Host "`n📈 Testing Metrics Endpoint..." -ForegroundColor Cyan

try {
    $metricsResponse = Invoke-WebRequest `
        -Uri "http://localhost:3000/api/dashboard/metrics" `
        -Method GET `
        -ErrorAction Stop
    
    $metrics = $metricsResponse.Content | ConvertFrom-Json
    
    Write-Host "`n✅ Metrics Retrieved!" -ForegroundColor Green
    Write-Host "LLM Latency (ms): $($metrics.metrics.llm_request_duration_ms)" -ForegroundColor Yellow
    Write-Host "Error Rate (%): $($metrics.metrics.agent_tool_error_rate_percent)" -ForegroundColor Yellow
    Write-Host "Risk Score: $($metrics.metrics.remediation_risk_score_last)" -ForegroundColor Yellow
    Write-Host "MTTR Saved (min): $($metrics.metrics.remediation_mttr_saved_minutes)" -ForegroundColor Yellow
    
} catch {
    Write-Host "❌ Error: $($_.Exception.Message)" -ForegroundColor Red
}

Write-Host "`n🎯 Next Steps:" -ForegroundColor Green
Write-Host "1. View dashboard: http://localhost:3301/dashboard/sre-copilot-ai-agents"
Write-Host "2. Run load test: npm run test:traffic"
Write-Host "3. Check logs: docker compose logs -f sre-copilot"
