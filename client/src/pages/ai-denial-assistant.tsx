import { useState, useRef, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import { useLocation } from "wouter";
import {
  Bot,
  Send,
  Loader2,
  TrendingUp,
  AlertCircle,
  FileText,
  Download,
  ListFilter,
  ChevronRight,
  Sparkles,
  DollarSign,
  Clock,
  MessageSquare
} from "lucide-react";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
}

interface DenialInsights {
  topReasons: Array<{ carcCode: string; description: string; count: number }>;
  highPriorityAmount: number;
  appealableAmount: number;
  totalDenials: number;
  totalAmount: number;
}

const suggestedPrompts = [
  "Which provider has the most denials?",
  "What is the highest denied CPT code?",
  "Which payer has the highest denial rate?",
  "Show me denial trends by month",
  "What are the top denial reasons?",
  "Explain CARC code 50",
  "How do I appeal a medical necessity denial?",
  "Which facility has the most denials?",
  "What is my average denial amount?",
  "Show me denials by aging bucket",
];

export default function AIDenialAssistant() {
  const { user, isLoading: authLoading } = useAuth();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "assistant",
      content: "Hello! I'm your AI Denial Management Assistant with access to your real denial data. I can answer specific questions about:\n\n• **Providers** - Which providers have the most denials\n• **CPT Codes** - Which procedures are most denied\n• **Payers** - Denial rates by insurance company\n• **Facilities** - Denials by location\n• **Trends** - Monthly denial patterns\n• **CARC/RARC Codes** - Explain reason codes and recommend appeals\n\nAsk me anything about your denials - I'll give you data-driven insights!\n\nHow can I help you today?",
      timestamp: new Date(),
    },
  ]);
  const [inputValue, setInputValue] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const { data: insights, isLoading: insightsLoading } = useQuery<DenialInsights>({
    queryKey: ["/api/ai/denial-insights"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/ai/denial-insights");
      return res.json();
    },
    staleTime: 60000,
  });

  const chatMutation = useMutation({
    mutationFn: async (question: string) => {
      const res = await apiRequest("POST", "/api/ai/denial-chat", {
        question,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
      });
      return res.json();
    },
    onSuccess: (data) => {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: data.answer,
          timestamp: new Date(),
        },
      ]);
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: `I'm sorry, I encountered an error: ${error.message}. Please make sure your LLM API key is configured in Settings > LLM Settings.`,
          timestamp: new Date(),
        },
      ]);
    },
  });

  const handleSendMessage = () => {
    if (!inputValue.trim() || chatMutation.isPending) return;

    const userMessage: ChatMessage = {
      role: "user",
      content: inputValue.trim(),
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMessage]);
    chatMutation.mutate(inputValue.trim());
    setInputValue("");
  };

  const handlePromptClick = (prompt: string) => {
    setInputValue(prompt);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const formatTime = (date: Date) => {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
    }).format(value);
  };

  if (authLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    );
  }

  if (!user) {
    return null;
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="container mx-auto">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-6">
          {/* Main Chat Area */}
          <div className="lg:col-span-2">
            <Card className="flex flex-col h-full max-h-[909px]">
              <CardHeader className="border-b p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3">
                    <div className="bg-primary/10 p-2 rounded-lg">
                      <Bot className="h-6 w-6 text-primary" />
                    </div>
                    <div>
                      <CardTitle data-testid="page-title">AI Denial Assistant</CardTitle>
                      <CardDescription>Intelligent analysis and recommendations</CardDescription>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-xs sm:text-sm text-muted-foreground mt-2 sm:mt-0">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="h-4 w-4" />
                      <span>Active Denials</span>
                      <Badge variant="secondary" data-testid="active-denials-count">
                        {insights?.totalDenials || 0}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      <DollarSign className="h-4 w-4" />
                      <span>Total Amount</span>
                      <Badge variant="outline" data-testid="total-amount">
                        {formatCurrency(insights?.totalAmount || 0)}
                      </Badge>
                    </div>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="p-5 flex flex-col flex-1 min-h-0">
                {/* Messages Area (internal scroll only) */}
                <ScrollArea className="flex-1">
                  <div className="space-y-4">
                    {messages.map((message, index) => (
                      <div
                        key={index}
                        className={`flex gap-3 ${message.role === "user" ? "justify-end" : "justify-start"}`}
                        data-testid={`chat-message-${index}`}
                      >
                        {message.role === "assistant" && (
                          <div className="flex-shrink-0">
                            <div className="bg-primary/10 p-2 rounded-full">
                              <Sparkles className="h-4 w-4 text-primary" />
                            </div>
                          </div>
                        )}
                        <div
                          className={`max-w-[80%] rounded-lg p-4 ${message.role === "user"
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted"
                            }`}
                        >
                          <div className="text-[10px] sm:text-xs mb-1 flex items-center gap-2">
                            {message.role === "assistant" ? (
                              <span>AI</span>
                            ) : (
                              <span>You</span>
                            )}
                            <span className="text-xs">{formatTime(message.timestamp)}</span>
                          </div>
                          <div className="whitespace-pre-wrap text-xs sm:text-sm leading-relaxed">
                            {message.content}
                          </div>
                        </div>
                        {message.role === "user" && (
                          <div className="flex-shrink-0">
                            <div className="bg-primary/20 p-2 rounded-full">
                              <MessageSquare className="h-4 w-4 text-primary" />
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                    {chatMutation.isPending && (
                      <div className="flex gap-3 justify-start">
                        <div className="flex-shrink-0">
                          <div className="bg-primary/10 p-2 rounded-full">
                            <Sparkles className="h-4 w-4 text-primary animate-pulse" />
                          </div>
                        </div>
                        <div className="bg-muted rounded-lg p-4">
                          <div className="flex items-center gap-2">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span>Thinking...</span>
                          </div>
                        </div>
                      </div>
                    )}
                    <div ref={messagesEndRef} />
                  </div>
                </ScrollArea>
              </CardContent>
              <CardFooter className="p-5 border-t">
                {/* Suggested Prompts */}
                <div className="space-y-3 sm:space-y-4">
                  <div className="text-xs sm:text-sm text-muted-foreground">Try asking:</div>
                  <div className="flex flex-wrap gap-2 sm:gap-3">
                    {suggestedPrompts.map((prompt, index) => (
                      <Button
                        key={index}
                        variant="outline"
                        size="sm"
                        onClick={() => handlePromptClick(prompt)}
                        className="text-[11px] sm:text-xs px-2 py-1 sm:px-3 sm:py-1.5 cursor-pointer"
                        data-testid={`suggested-prompt-${index}`}
                      >
                        {prompt}
                      </Button>
                    ))}
                  </div>

                  {/* Input Area */}
                  <div className="flex flex-col sm:flex-row gap-2 sm:gap-3">
                    <Input
                      value={inputValue}
                      onChange={(e) => setInputValue(e.target.value)}
                      onKeyDown={handleKeyDown}
                      placeholder="Ask about denials, CARC/RARC codes, or analysis..."
                      disabled={chatMutation.isPending}
                      className="flex-1 text-sm"
                      data-testid="chat-input"
                    />
                    <Button
                      onClick={handleSendMessage}
                      disabled={!inputValue.trim() || chatMutation.isPending}
                      data-testid="send-button"
                      className="w-full sm:w-auto cursor-pointer"
                    >
                      {chatMutation.isPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>
              </CardFooter>
            </Card>
          </div>

          {/* Right Sidebar - Insights & Quick Actions */}
          <div className="space-y-6 h-full">
            {/* Quick Insights */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <TrendingUp className="h-5 w-5" />
                  Quick Insights
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Top Denial Reasons */}
                <div>
                  <h4 className="font-medium mb-3">Top Denial Reasons</h4>
                  {insightsLoading ? (
                    <div className="flex items-center justify-center py-4">
                      <Loader2 className="h-5 w-5 animate-spin" />
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {insights?.topReasons?.map((reason, index) => (
                        <div
                          key={index}
                          className="flex items-center justify-between py-2 px-3 bg-muted/50 rounded-lg"
                          data-testid={`top-reason-${index}`}
                        >
                          <span className="text-sm font-medium">{reason.carcCode}</span>
                          <Badge variant="secondary">{reason.count}</Badge>
                        </div>
                      ))}
                      {(!insights?.topReasons || insights.topReasons.length === 0) && (
                        <div className="text-sm text-muted-foreground text-center py-4">
                          No denial data available
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <Separator />

                {/* Recovery Potential */}
                <div>
                  <h4 className="font-medium mb-3 flex items-center gap-2">
                    <TrendingUp className="h-4 w-4 text-green-500" />
                    Recovery Potential
                  </h4>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">High Priority</span>
                      <span className="font-medium" data-testid="high-priority-amount">
                        {formatCurrency(insights?.highPriorityAmount || 0)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">Appealable</span>
                      <span className="font-medium" data-testid="appealable-amount">
                        {formatCurrency(insights?.appealableAmount || 0)}
                      </span>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Quick Actions */}
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Quick Actions</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 " >
                <Button
                  variant="outline"
                  className="w-full justify-start gap-2 cursor-pointer"
                  onClick={() => navigate("/denials")}
                  data-testid="action-view-denials"
                >
                  <ListFilter className="h-4 w-4" />
                  View All Denials
                  <ChevronRight className="h-4 w-4 ml-auto" />
                </Button>
                <Button
                  variant="outline"
                  className="w-full justify-start gap-2 cursor-pointer"
                  onClick={() => navigate("/denial-rules")}
                  data-testid="action-denial-rules"
                >
                  <FileText className="h-4 w-4" />
                  Denial Rules
                  <ChevronRight className="h-4 w-4 ml-auto" />
                </Button>
                <Button
                  variant="outline"
                  className="w-full justify-start gap-2 cursor-pointer"
                  onClick={() => navigate("/carc-rarc")}
                  data-testid="action-carc-rarc"
                >
                  <AlertCircle className="h-4 w-4" />
                  CARC/RARC Master
                  <ChevronRight className="h-4 w-4 ml-auto" />
                </Button>
                <Button
                  variant="outline"
                  className="w-full justify-start gap-2 cursor-pointer"
                  onClick={() => {
                    toast({
                      title: "Export Started",
                      description: "Your analysis export will download shortly.",
                    });
                  }}
                  data-testid="action-export"
                >
                  <Download className="h-4 w-4" />
                  Export Analysis
                  <ChevronRight className="h-4 w-4 ml-auto" />
                </Button>
              </CardContent>
            </Card>

            {/* Status Info */}
            <Card>
              <CardContent className="pt-4">
                <div className="text-xs text-muted-foreground space-y-1">
                  <div className="flex items-center gap-2">
                    <Clock className="h-3 w-3" />
                    <span>Data refreshed in real-time</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-3 w-3" />
                    <span>Powered by configured LLM provider</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
