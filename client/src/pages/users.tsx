import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  MoreHorizontal,
  Search,
  Shield,
  UserPlus,
  Lock,
  Unlock,
  RefreshCw,
  UserCheck,
  UserX,
  Trash2,
  Pencil,
  Eye,
  Users,
  UserCog,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { User } from "@shared/schema";
import { useAuth } from "@/hooks/useAuth";

const USERS_ITEMS_PER_PAGE_OPTIONS = [10, 25, 50, 100];

interface UsersApiResponse {
  data: User[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export default function UsersPage() {
  const [searchTerm, setSearchTerm] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [itemsPerPage, setItemsPerPage] = useState<number>(10);
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [isViewDialogOpen, setIsViewDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);

  const queryClient = useQueryClient();
  const { user: currentUser, refetch: refetchAuth } = useAuth();
  const isAdmin = currentUser?.role === 'Admin';

  // Refetch auth on page mount to ensure fresh role data
  useEffect(() => {
    refetchAuth();
  }, [refetchAuth]);

  // Reset to first page whenever filters/search change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, roleFilter, statusFilter]);

  const handlePageChange = (page: number, totalPages: number) => {
    if (page < 1 || (totalPages > 0 && page > totalPages)) return;
    setCurrentPage(page);
  };

  const handleItemsPerPageChange = (value: string) => {
    const nextSize = Number(value) || 10;
    setItemsPerPage(nextSize);
    setCurrentPage(1);
  };

  const { data: usersResponse, isLoading } = useQuery<UsersApiResponse>({
    queryKey: ["/api/users", { page: currentPage, pageSize: itemsPerPage, searchTerm, roleFilter, statusFilter }],
    queryFn: async ({ queryKey }) => {
      const [base, params] = queryKey as [
        string,
        {
          page: number;
          pageSize: number;
          searchTerm: string;
          roleFilter: string;
          statusFilter: string;
        },
      ];

      const url = new URL(base, window.location.origin);
      url.searchParams.set("page", String(params.page));
      url.searchParams.set("pageSize", String(params.pageSize));

      if (params.searchTerm && params.searchTerm.trim() !== "") {
        url.searchParams.set("search", params.searchTerm.trim());
      }
      if (params.roleFilter && params.roleFilter !== "all") {
        url.searchParams.set("role", params.roleFilter);
      }
      if (params.statusFilter && params.statusFilter !== "all") {
        url.searchParams.set("status", params.statusFilter);
      }

      const res = await fetch(url.toString(), { credentials: "include" });
      if (!res.ok) {
        const text = (await res.text()) || res.statusText;
        throw new Error(`${res.status}: ${text}`);
      }
      return (await res.json()) as UsersApiResponse;
    },
  });

  const users: User[] = usersResponse?.data ?? [];

  // Mutations
  const createUserMutation = useMutation({
    mutationFn: async (userData: any) => {
      const res = await apiRequest("POST", "/api/users", userData);
      return res.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setIsAddDialogOpen(false);
      if (data?.emailSent === false) {
        toast({
          title: "User created, but email failed",
          description: data?.temporaryPassword
            ? `Temporary password: ${data.temporaryPassword}`
            : (data?.emailError || "Failed to send email"),
          variant: "destructive",
        });
      } else {
        toast({ title: "User created successfully" });
      }
    },
    onError: (error: Error) => {
      toast({ title: "Failed to create user", description: error.message, variant: "destructive" });
    },
  });

  const updateUserMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) => {
      const res = await apiRequest("PUT", `/api/users/${id}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setIsEditDialogOpen(false);
      setSelectedUser(null);
      toast({ title: "User updated successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to update user", description: error.message, variant: "destructive" });
    },
  });

  const deleteUserMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/users/${id}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setIsDeleteDialogOpen(false);
      setSelectedUser(null);
      toast({ title: "User deleted successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to delete user", description: error.message, variant: "destructive" });
    },
  });

  const lockUserMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/users/${id}/lock`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      toast({ title: "User locked successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to lock user", description: error.message, variant: "destructive" });
    },
  });

  const unlockUserMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/users/${id}/unlock`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      toast({ title: "User unlocked successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to unlock user", description: error.message, variant: "destructive" });
    },
  });

  const resetUserMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/users/${id}/reset`);
      return res.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      if (data?.emailSent === false) {
        toast({
          title: "User reset, but email failed",
          description: data?.temporaryPassword
            ? `Temporary password: ${data.temporaryPassword}`
            : (data?.emailError || "Failed to send email"),
          variant: "destructive",
        });
      } else {
        toast({ title: "User reset successfully" });
      }
    },
    onError: (error: Error) => {
      toast({ title: "Failed to reset user", description: error.message, variant: "destructive" });
    },
  });

  const activateUserMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/users/${id}/activate`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      toast({ title: "User activated successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to activate user", description: error.message, variant: "destructive" });
    },
  });

  const approveUserMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/users/${id}/approve`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      toast({ title: "User approved successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to approve user", description: error.message, variant: "destructive" });
    },
  });

  const deactivateUserMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/users/${id}/deactivate`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      toast({ title: "User deactivated successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to deactivate user", description: error.message, variant: "destructive" });
    },
  });

  const updateRoleMutation = useMutation({
    mutationFn: async ({ id, role }: { id: string; role: string }) => {
      const res = await apiRequest("PATCH", `/api/users/${id}/role`, { role });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
      toast({ title: "Role updated successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to update role", description: error.message, variant: "destructive" });
    },
  });

  // Users are already filtered and paginated on the server based on search / role / status / page
  const filteredUsers = users;

  const getUserName = (user: User) => {
    const name = [user.firstName, user.lastName].filter(Boolean).join(" ");
    return name || user.email || user.userName || "User";
  };

  const getUserInitials = (user: User) => {
    const first = user.firstName?.[0] || "";
    const last = user.lastName?.[0] || "";
    return (first + last).toUpperCase() || user.email?.[0]?.toUpperCase() || user.userName?.[0]?.toUpperCase() || "U";
  };

  const getStatusBadge = (user: User) => {
    if (user.isLocked) {
      return <Badge variant="destructive" className="gap-1"><Lock className="h-3 w-3" /> Locked</Badge>;
    }
    if (user.isApproved === false) {
      return <Badge className="gap-1 bg-yellow-500 hover:bg-yellow-600"><Shield className="h-3 w-3" /> Pending</Badge>;
    }
    if (user.isActive === false) {
      return <Badge variant="secondary" className="gap-1"><UserX className="h-3 w-3" /> Inactive</Badge>;
    }
    return <Badge variant="default" className="gap-1 bg-green-600"><UserCheck className="h-3 w-3" /> Active</Badge>;
  };

  const getRoleBadge = (role: string | null) => {
    switch (role) {
      case 'Admin':
        return <Badge className="gap-1 bg-purple-600"><Shield className="h-3 w-3" /> Admin</Badge>;
      case 'Analyst':
        return <Badge variant="outline" className="gap-1"><UserCog className="h-3 w-3" /> Analyst</Badge>;
      default:
        return <Badge variant="secondary" className="gap-1"><Eye className="h-3 w-3" /> Viewer</Badge>;
    }
  };

  // Stats
  const totalUsers = usersResponse?.total ?? users.length;
  const activeUsers = users.filter(u => u.isActive !== false && !u.isLocked && u.isApproved !== false).length;
  const lockedUsers = users.filter(u => u.isLocked).length;
  const adminUsers = users.filter(u => u.role === 'Admin').length;
  const totalPages = usersResponse?.totalPages ?? 0;
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + users.length;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight" data-testid="page-title">User Management</h2>
          <p className="text-muted-foreground">
            Manage team members, roles, and access permissions.
          </p>
        </div>
        {isAdmin && (
          <Button className="cursor-pointer" onClick={() => setIsAddDialogOpen(true)} data-testid="button-add-user">
            <UserPlus className="h-4 w-4 mr-2" />
            Add User
          </Button>
        )}
      </div>

      {/* Stats Cards */}
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Users</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="stat-total-users">{totalUsers}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Active Users</CardTitle>
            <UserCheck className="h-4 w-4 text-green-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600" data-testid="stat-active-users">{activeUsers}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Locked Users</CardTitle>
            <Lock className="h-4 w-4 text-destructive" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-destructive" data-testid="stat-locked-users">{lockedUsers}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Administrators</CardTitle>
            <Shield className="h-4 w-4 text-purple-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-purple-600" data-testid="stat-admin-users">{adminUsers}</div>
          </CardContent>
        </Card>
      </div>

      {/* Users Table */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <CardTitle>Team Members ({filteredUsers.length})</CardTitle>
            <div className="flex flex-col md:flex-row gap-2">
              <div className="relative w-full md:w-64">
                <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search users..."
                  className="pl-8 h-9"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  data-testid="input-search-users"
                />
              </div>
              <Select value={roleFilter} onValueChange={setRoleFilter}>
                <SelectTrigger className="w-full md:w-32 h-9 cursor-pointer" data-testid="select-role-filter">
                  <SelectValue placeholder="Role" />
                </SelectTrigger>
                <SelectContent className="cursor-pointer">
                  <SelectItem className="cursor-pointer" value="all">All Roles</SelectItem>
                  <SelectItem className="cursor-pointer" value="Admin">Admin</SelectItem>
                  <SelectItem className="cursor-pointer" value="Analyst">Analyst</SelectItem>
                  <SelectItem className="cursor-pointer" value="Viewer">Viewer</SelectItem>
                </SelectContent>
              </Select>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-full md:w-32 h-9 cursor-pointer" data-testid="select-status-filter">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent className="cursor-pointer">
                  <SelectItem className="cursor-pointer" value="all">All Status</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem className="cursor-pointer" value="pending">Pending Approval</SelectItem>
                  <SelectItem className="cursor-pointer" value="inactive">Inactive</SelectItem>
                  <SelectItem className="cursor-pointer" value="locked">Locked</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex items-center justify-center py-12">
              <div className="text-center">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-4"></div>
                <p className="text-muted-foreground text-sm">Loading users...</p>
              </div>
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="flex items-center justify-center py-12">
              <div className="text-center">
                <Users className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                <p className="text-muted-foreground">No users found</p>
              </div>
            </div>
          ) : (
            <>
              <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[280px]">User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Last Login</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredUsers.map((user) => (
                  <TableRow key={user.id} data-testid={`row-user-${user.id}`}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <Avatar className="h-9 w-9">
                          <AvatarImage src={user.profileImageUrl || undefined} />
                          <AvatarFallback>{getUserInitials(user)}</AvatarFallback>
                        </Avatar>
                        <div className="flex flex-col">
                          <span className="font-medium text-sm">{getUserName(user)}</span>
                          <span className="text-xs text-muted-foreground">{user.email || user.userName}</span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      {isAdmin && user.id !== currentUser?.id ? (
                        <Select
                          value={user.role || 'Viewer'}
                          onValueChange={(role) => updateRoleMutation.mutate({ id: user.id, role })}
                        >
                          <SelectTrigger className="w-28 h-8 cursor-pointer" data-testid={`select-role-${user.id}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="cursor-pointer">
                            <SelectItem className="cursor-pointer" value="Admin">Admin</SelectItem>
                            <SelectItem className="cursor-pointer" value="Analyst">Analyst</SelectItem>
                            <SelectItem className="cursor-pointer" value="Viewer">Viewer</SelectItem>
                          </SelectContent>
                        </Select>
                      ) : (
                        getRoleBadge(user.role)
                      )}
                    </TableCell>
                    <TableCell>{getStatusBadge(user)}</TableCell>
                    <TableCell className="text-muted-foreground text-sm">
                      {user.department || "-"}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-sm">
                      {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleDateString() : "Never"}
                    </TableCell>
                    <TableCell className="text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" className="h-8 w-8 p-0 cursor-pointer" data-testid={`button-actions-${user.id}`}>
                            <span className="sr-only">Open menu</span>
                            <MoreHorizontal className="h-4 w-4 cursor-pointer" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuLabel>Actions</DropdownMenuLabel>
                          <DropdownMenuItem
                            className="cursor-pointer"
                            onClick={() => {
                              setSelectedUser(user);
                              setIsViewDialogOpen(true);
                            }}
                            data-testid={`action-view-${user.id}`}
                          >
                            <Eye className="mr-2 h-4 w-4 cursor-pointer" />
                            View Details
                          </DropdownMenuItem>
                          {(isAdmin || user.id === currentUser?.id) && (
                            <DropdownMenuItem
                              className="cursor-pointer"
                              onClick={() => {
                                setSelectedUser(user);
                                setIsEditDialogOpen(true);
                              }}
                              data-testid={`action-edit-${user.id}`}
                            >
                              <Pencil className="mr-2 h-4 w-4 cursor-pointer" />
                              Edit User
                            </DropdownMenuItem>
                          )}
                          {isAdmin && user.id !== currentUser?.id && (
                            <>
                              <DropdownMenuSeparator />
                              {user.isApproved === false && (
                                <DropdownMenuItem
                                  className="cursor-pointer"
                                  onClick={() => approveUserMutation.mutate(user.id)}
                                  data-testid={`action-approve-${user.id}`}
                                >
                                  <UserCheck className="mr-2 h-4 w-4 cursor-pointer" />
                                  Approve User
                                </DropdownMenuItem>
                              )}
                              {user.isLocked ? (
                                <DropdownMenuItem
                                  className="cursor-pointer"
                                  onClick={() => unlockUserMutation.mutate(user.id)}
                                  data-testid={`action-unlock-${user.id}`}
                                >
                                  <Unlock className="mr-2 h-4 w-4 cursor-pointer" />
                                  Unlock User
                                </DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem
                                  className="cursor-pointer"
                                  onClick={() => lockUserMutation.mutate(user.id)}
                                  data-testid={`action-lock-${user.id}`}
                                >
                                  <Lock className="mr-2 h-4 w-4 cursor-pointer" />
                                  Lock User
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem
                                className="cursor-pointer"
                                onClick={() => resetUserMutation.mutate(user.id)}
                                data-testid={`action-reset-${user.id}`}
                              >
                                <RefreshCw className="mr-2 h-4 w-4 cursor-pointer text-blue-600" />
                                Reset User
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              {user.isActive === false ? (
                                <DropdownMenuItem
                                  className="cursor-pointer"
                                  onClick={() => activateUserMutation.mutate(user.id)}
                                  data-testid={`action-activate-${user.id}`}
                                >
                                  <UserCheck className="mr-2 h-4 w-4 cursor-pointer text-green-600" />
                                  Activate User
                                </DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem
                                  className="cursor-pointer"
                                  onClick={() => deactivateUserMutation.mutate(user.id)}
                                  data-testid={`action-deactivate-${user.id}`}
                                >
                                  <UserX className="mr-2 h-4 w-4 cursor-pointer text-red-600" />
                                  Deactivate User
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                className="cursor-pointer text-destructive"
                                onClick={() => {
                                  setSelectedUser(user);
                                  setIsDeleteDialogOpen(true);
                                }}
                                data-testid={`action-delete-${user.id}`}
                              >
                                <Trash2 className="mr-2 h-4 w-4 cursor-pointer text-destructive" />
                                Delete User
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              </Table>
              {/* Pagination - match Charges page style */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mt-4 text-xs md:text-sm text-muted-foreground">
                <div className="flex items-center gap-2">
                  <span>Show</span>
                  <Select
                    value={String(itemsPerPage)}
                    onValueChange={handleItemsPerPageChange}
                  >
                    <SelectTrigger className="w-[70px] h-8 cursor-pointer">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="cursor-pointer">
                      {USERS_ITEMS_PER_PAGE_OPTIONS.map((option) => (
                        <SelectItem
                          className="cursor-pointer"
                          key={option}
                          value={String(option)}
                        >
                          {option}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <span>per page</span>
                </div>

                <div className="flex items-center gap-2">
                  <span>
                    Showing{" "}
                    {totalUsers === 0 ? 0 : startIndex + 1} to{" "}
                    {Math.min(endIndex, totalUsers)} of {totalUsers}
                  </span>
                  <div className="flex items-center gap-1 ml-4">
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-8 w-8 cursor-pointer"
                      onClick={() => handlePageChange(currentPage - 1, totalPages)}
                      disabled={currentPage === 1 || totalPages === 0}
                      data-testid="button-prev-page"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                      let pageNum: number;
                      if (totalPages <= 5) {
                        pageNum = i + 1;
                      } else if (currentPage <= 3) {
                        pageNum = i + 1;
                      } else if (currentPage >= totalPages - 2) {
                        pageNum = totalPages - 4 + i;
                      } else {
                        pageNum = currentPage - 2 + i;
                      }
                      return (
                        <Button
                          key={pageNum}
                          variant={currentPage === pageNum ? "default" : "outline"}
                          size="icon"
                          className="h-8 w-8 cursor-pointer"
                          onClick={() => handlePageChange(pageNum, totalPages)}
                          data-testid={`button-page-${pageNum}`}
                        >
                          {pageNum}
                        </Button>
                      );
                    })}
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-8 w-8 cursor-pointer"
                      onClick={() => handlePageChange(currentPage + 1, totalPages)}
                      disabled={currentPage === totalPages || totalPages === 0}
                      data-testid="button-next-page"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Add User Dialog */}
      <AddUserDialog
        open={isAddDialogOpen}
        onOpenChange={setIsAddDialogOpen}
        onSubmit={(data) => createUserMutation.mutate(data)}
        isLoading={createUserMutation.isPending}
      />

      {/* Edit User Dialog */}
      <EditUserDialog
        open={isEditDialogOpen}
        onOpenChange={setIsEditDialogOpen}
        user={selectedUser}
        onSubmit={(data) => selectedUser && updateUserMutation.mutate({ id: selectedUser.id, data })}
        isLoading={updateUserMutation.isPending}
        isAdmin={isAdmin}
      />

      {/* View User Dialog */}
      <ViewUserDialog
        open={isViewDialogOpen}
        onOpenChange={setIsViewDialogOpen}
        user={selectedUser}
      />

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you sure?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete the user account for {selectedUser?.email}. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer" data-testid="button-cancel-delete">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="cursor-pointer bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => selectedUser && deleteUserMutation.mutate(selectedUser.id)}
              data-testid="button-confirm-delete"
            >
              <Trash2 className="mr-2 h-4 w-4 cursor-pointer text-destructive" />
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// Add User Dialog Component
function AddUserDialog({
  open,
  onOpenChange,
  onSubmit,
  isLoading
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (data: any) => void;
  isLoading: boolean;
}) {
  const [formData, setFormData] = useState({
    userName: "",
    email: "",
    firstName: "",
    lastName: "",
    role: "Viewer",
    department: "",
    phone: "",
    notes: "",
    userPassword: ""
  });

  const [errors, setErrors] = useState<{
    userName?: string;
    email?: string;
    firstName?: string;
    lastName?: string;
    userPassword?: string;
    
  }>({});

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const newErrors: typeof errors = {};

    if (!formData.userName.trim()) {
      newErrors.userName = "User name is required";
    } else if (formData.userName.trim().length > 15) {
      newErrors.userName = "User name must be 15 characters or less";
    }

    if (!formData.email.trim()) {
      newErrors.email = "Email is required";
    } else if (!formData.email.includes("@")) {
      newErrors.email = "Please enter a valid email address";
    }
    if (!formData.firstName.trim()) {
      newErrors.firstName = "First name is required";
    }
    if (!formData.lastName.trim()) {
      newErrors.lastName = "Last name is required";
    }

    if (!formData.userPassword.trim()) {
      newErrors.userPassword = "Password is required";
    }
    

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    onSubmit(formData);
    resetForm();
  };

  const resetForm = () => {
    setFormData({
      userName: "",
      email: "",
      firstName: "",
      lastName: "",
      role: "Viewer",
      department: "",
      phone: "",
      notes: "",
      userPassword: "",
    });
    setErrors({});
  };

  const closeAddUserDialog = () => {
    resetForm();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(isOpen) => {
      if (!isOpen) closeAddUserDialog();
    }}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>Add New User</DialogTitle>
          <DialogDescription>
            Create a new user account. They will be able to sign in using their user name.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} noValidate>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="userName">User Name *</Label>
              <Input
                id="userName"
                type="text"
                placeholder="username (max 15 chars)"
                value={formData.userName}
                onChange={(e) => {
                  setFormData({ ...formData, userName: e.target.value });
                  if (errors.userName) setErrors({ ...errors, userName: undefined });
                }}
                data-testid="input-add-username"
              />
              {errors.userName && (
                <p className="mt-1 text-xs text-red-500">{errors.userName}</p>
              )}
            </div>
            <div className="grid gap-4 py-4">
            <div className="grid gap-2">
                <Label htmlFor="userPassword">Password *</Label>
                <Input
                  id="userPassword"
                  type="password"
                  placeholder="At least 8 characters"
                  value={formData.userPassword}
                  onChange={(e) => {
                    setFormData({ ...formData, userPassword: e.target.value });
                    if (errors.userPassword) setErrors({ ...errors, userPassword: undefined });
                  }}
                  data-testid="input-add-password"
                />
                {errors.userPassword && (
                  <p className="mt-1 text-xs text-red-500">{errors.userPassword}</p>
                )}
              </div>
             
            </div>
            <div className="grid gap-2">
              <Label htmlFor="email">Email *</Label>
              <Input
                id="email"
                type="email"
                placeholder="name@company.com"
                value={formData.email}
                onChange={(e) => {
                  setFormData({ ...formData, email: e.target.value });
                  if (errors.email) setErrors({ ...errors, email: undefined });
                }}
                data-testid="input-add-email"
              />
              {errors.email && (
                <p className="mt-1 text-xs text-red-500">{errors.email}</p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="firstName">First Name</Label>
                <Input
                  id="firstName"
                  placeholder="John"
                  value={formData.firstName}
                  onChange={(e) => {
                    setFormData({ ...formData, firstName: e.target.value });
                    if (errors.firstName) setErrors({ ...errors, firstName: undefined });
                  }}
                  data-testid="input-add-firstname"
                />
                {errors.firstName && (
                  <p className="mt-1 text-xs text-red-500">{errors.firstName}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="lastName">Last Name</Label>
                <Input
                  id="lastName"
                  placeholder="Doe"
                  value={formData.lastName}
                  onChange={(e) => {
                    setFormData({ ...formData, lastName: e.target.value });
                    if (errors.lastName) setErrors({ ...errors, lastName: undefined });
                  }}
                  data-testid="input-add-lastname"
                />
                {errors.lastName && (
                  <p className="mt-1 text-xs text-red-500">{errors.lastName}</p>
                )}
              </div>
            </div>           
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="role">Role</Label>
                <Select value={formData.role} onValueChange={(role) => setFormData({ ...formData, role })}>
                  <SelectTrigger className="cursor-pointer" data-testid="select-add-role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="cursor-pointer">
                    <SelectItem className="cursor-pointer" value="Admin">Admin</SelectItem>
                    <SelectItem className="cursor-pointer" value="Analyst">Analyst</SelectItem>
                    <SelectItem className="cursor-pointer" value="Viewer">Viewer</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="department">Department</Label>
                <Input
                  id="department"
                  placeholder="Billing"
                  value={formData.department}
                  onChange={(e) => setFormData({ ...formData, department: e.target.value })}
                  data-testid="input-add-department"
                />
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="phone">Phone</Label>
              <Input
                id="phone"
                placeholder="(555) 123-4567"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                data-testid="input-add-phone"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="notes">Notes</Label>
              <Textarea
                id="notes"
                placeholder="Additional notes about this user..."
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                data-testid="input-add-notes"
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" className="cursor-pointer" variant="outline" onClick={() => closeAddUserDialog()} data-testid="button-cancel-add">
              Cancel
            </Button>
            <Button type="submit" className="cursor-pointer" disabled={isLoading} data-testid="button-submit-add">
              {isLoading ? "Creating..." : "Create User"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Edit User Dialog Component
function EditUserDialog({
  open,
  onOpenChange,
  user,
  onSubmit,
  isLoading,
  isAdmin
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: User | null;
  onSubmit: (data: any) => void;
  isLoading: boolean;
  isAdmin: boolean;
}) {
  const [formData, setFormData] = useState({
    email: "",
    firstName: "",
    lastName: "",
    role: "Viewer",
    department: "",
    phone: "",
    notes: "",
  });

  const [errors, setErrors] = useState<{
    email?: string;
    firstName?: string;
    lastName?: string;
  }>({});

  // Update form when user changes
  useEffect(() => {
    if (user && open) {
      setFormData({
        email: user.email || "",
        firstName: user.firstName || "",
        lastName: user.lastName || "",
        role: user.role || "Viewer",
        department: user.department || "",
        phone: user.phone || "",
        notes: user.notes || "",
      });
      setErrors({});
    }
  }, [user, open]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const newErrors: typeof errors = {};

    if (!formData.email.trim()) {
      newErrors.email = "Email is required";
    } else if (!formData.email.includes("@")) {
      newErrors.email = "Please enter a valid email address";
    }
    if (!formData.firstName.trim()) {
      newErrors.firstName = "First name is required";
    }
    if (!formData.lastName.trim()) {
      newErrors.lastName = "Last name is required";
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    onSubmit(formData);
  };

  const closeEditUserDialog = () => {
    onOpenChange(false);
    setErrors({});
    setFormData({
      email: "",
      firstName: "",
      lastName: "",
      role: "Viewer",
      department: "",
      phone: "",
      notes: "",
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>Edit User</DialogTitle>
          <DialogDescription>
            Update user information for {user?.email}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} noValidate>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="edit-email">Email</Label>
              <Input
                id="edit-email"
                type="email"
                value={formData.email}
                onChange={(e) => {
                  setFormData({ ...formData, email: e.target.value });
                  if (errors.email) setErrors({ ...errors, email: undefined });
                }}
                data-testid="input-edit-email"
              />
              {errors.email && (
                <p className="mt-1 text-xs text-red-500">{errors.email}</p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-firstName">First Name</Label>
                <Input
                  id="edit-firstName"
                  value={formData.firstName}
                  onChange={(e) => {
                    setFormData({ ...formData, firstName: e.target.value });
                    if (errors.firstName) setErrors({ ...errors, firstName: undefined });
                  }}
                  data-testid="input-edit-firstname"
                />
                {errors.firstName && (
                  <p className="mt-1 text-xs text-red-500">{errors.firstName}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="edit-lastName">Last Name</Label>
                <Input
                  id="edit-lastName"
                  value={formData.lastName}
                  onChange={(e) => {
                    setFormData({ ...formData, lastName: e.target.value });
                    if (errors.lastName) setErrors({ ...errors, lastName: undefined });
                  }}
                  data-testid="input-edit-lastname"
                />
                {errors.lastName && (
                  <p className="mt-1 text-xs text-red-500">{errors.lastName}</p>
                )}
              </div>
            </div>
            {isAdmin && (
              <div className="grid gap-2">
                <Label htmlFor="edit-role">Role</Label>
                <Select value={formData.role} onValueChange={(role) => setFormData({ ...formData, role })}>
                  <SelectTrigger className="cursor-pointer" data-testid="select-edit-role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="cursor-pointer">
                    <SelectItem className="cursor-pointer" value="Admin">Admin</SelectItem>
                    <SelectItem className="cursor-pointer" value="Analyst">Analyst</SelectItem>
                    <SelectItem className="cursor-pointer" value="Viewer">Viewer</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-department">Department</Label>
                <Input
                  id="edit-department"
                  value={formData.department}
                  onChange={(e) => setFormData({ ...formData, department: e.target.value })}
                  data-testid="input-edit-department"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="edit-phone">Phone</Label>
                <Input
                  id="edit-phone"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  data-testid="input-edit-phone"
                />
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-notes">Notes</Label>
              <Textarea
                id="edit-notes"
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                data-testid="input-edit-notes"
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" className="cursor-pointer" variant="outline" onClick={() => closeEditUserDialog()} data-testid="button-cancel-edit">
              Cancel
            </Button>
            <Button type="submit" disabled={isLoading} data-testid="button-submit-edit" className="cursor-pointer">
              {isLoading ? "Saving..." : "Save Changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// View User Dialog Component
function ViewUserDialog({
  open,
  onOpenChange,
  user
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: User | null;
}) {
  if (!user) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>User Details</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-4">
          <div className="flex items-center gap-4">
            <Avatar className="h-16 w-16">
              <AvatarImage src={user.profileImageUrl || undefined} />
              <AvatarFallback className="text-lg">
                {(user.firstName?.[0] || "") + (user.lastName?.[0] || "") || "U"}
              </AvatarFallback>
            </Avatar>
            <div>
              <h3 className="font-semibold text-lg">
                {[user.firstName, user.lastName].filter(Boolean).join(" ") || "User"}
              </h3>
              <p className="text-sm text-muted-foreground">{user.email}</p>
              <div className="flex gap-2 mt-2">
                <Badge>{user.role}</Badge>
                {user.isLocked && <Badge variant="destructive">Locked</Badge>}
                {!user.isActive && <Badge variant="secondary">Inactive</Badge>}
                {user.isApproved === false && <Badge className="bg-yellow-500">Pending</Badge>}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label className="text-xs text-muted-foreground">Department</Label>
              <p className="text-sm font-medium">{user.department || "-"}</p>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">Phone</Label>
              <p className="text-sm font-medium">{user.phone || "-"}</p>
            </div>
            <div className="col-span-2">
              <Label className="text-xs text-muted-foreground">Notes</Label>
              <p className="text-sm font-medium bg-muted p-2 rounded-md mt-1 min-h-[60px]">
                {user.notes || "No notes available."}
              </p>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">Last Login</Label>
              <p className="text-sm font-medium">
                {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : "Never"}
              </p>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">Created At</Label>
              <p className="text-sm font-medium">
                {user.createdAt ? new Date(user.createdAt).toLocaleDateString() : "-"}
              </p>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
