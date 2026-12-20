"use client";

import type React from "react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { MainLayout } from "@/components/layout/main-layout";
import { PageLoading } from "@/components/ui/page-loading";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ArrowLeft, FileText, Loader2, Search, User, Plus } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { PatientCareStatusBadge } from "@/components/patient-care-status-badge";
import {
  usePatientStore,
  type PatientSearchResult,
} from "@/lib/client/stores/patient-store";
import { hasFeatureRole } from "@/lib/client/permissions";
import { useAuth } from "@/context/auth-context";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import { Toaster } from "@/components/ui/toaster";

export default function PatientSearchPage() {
  const router = useRouter();
  const { user } = useAuth();
  const [searchTerm, setSearchTerm] = useState("");
  const [searchBy, setSearchBy] = useState("name");
  const [searchResults, setSearchResults] = useState<PatientSearchResult[]>([]);
  const [totalResults, setTotalResults] = useState(0);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const debouncedSearchTerm = useDebouncedSearch(searchTerm);
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(
    null,
  );

  // Add state for search suggestions and pagination
  const [searchSuggestions, setSearchSuggestions] = useState<
    PatientSearchResult[]
  >([]);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage] = useState(10);

  // Get patients from the store
  const searchPatientsPage = usePatientStore(
    (state) => state.searchPatientsPage,
  );
  const patientError = usePatientStore((state) => state.error);
  const canRegisterPatient = hasFeatureRole(user?.role, "patientRegistration");

  const totalPages = Math.ceil(totalResults / itemsPerPage);

  const handleSearchInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchTerm(e.target.value);
    setSelectedPatientId(null);
    setSearchResults([]);
    setSearchSuggestions([]);
    setHasSearched(false);
    setCurrentPage(1);
  };

  useEffect(() => {
    let active = true;
    if (selectedPatientId) {
      setSearchSuggestions([]);
      setIsSearching(false);
      setIsLoadingSuggestions(false);
      return;
    }
    if (!debouncedSearchTerm || debouncedSearchTerm !== searchTerm.trim()) {
      setSearchSuggestions([]);
      setSearchResults([]);
      setTotalResults(0);
      setIsLoadingSuggestions(false);
      setIsSearching(false);
      setHasSearched(false);
      return;
    }
    setIsSearching(true);
    setIsLoadingSuggestions(true);
    setHasSearched(true);
    void searchPatientsPage(
      debouncedSearchTerm,
      searchBy,
      currentPage,
      itemsPerPage,
    )
      .then((result) => {
        if (active) {
          setSearchResults(result.patients);
          setTotalResults(result.total);
          setSearchSuggestions(result.patients.slice(0, 5));
        }
      })
      .catch(() => {
        if (active) {
          setSearchResults([]);
          setTotalResults(0);
          setSearchSuggestions([]);
        }
      })
      .finally(() => {
        if (active) {
          setIsSearching(false);
          setIsLoadingSuggestions(false);
        }
      });
    return () => {
      active = false;
    };
  }, [
    debouncedSearchTerm,
    searchTerm,
    searchBy,
    currentPage,
    itemsPerPage,
    searchPatientsPage,
    selectedPatientId,
  ]);

  // Function to select a patient from suggestions
  const handleSuggestionSelect = (patient: PatientSearchResult) => {
    setSearchSuggestions([]);
    setSearchTerm(
      searchBy === "name"
        ? patient.name
        : searchBy === "id"
          ? patient.id
          : patient.phone,
    );
    setSelectedPatientId(patient.id);
    setSearchResults([patient]);
    setTotalResults(1);
    setCurrentPage(1);
    setHasSearched(true);
  };

  // Update pagination
  const handlePageChange = (page: number) => {
    setCurrentPage(page);
  };

  const handleSearch = async () => {
    if (
      !debouncedSearchTerm ||
      debouncedSearchTerm !== searchTerm.trim() ||
      selectedPatientId
    )
      return;

    setIsSearching(true);
    setHasSearched(true);
    try {
      const result = await searchPatientsPage(
        debouncedSearchTerm,
        searchBy,
        currentPage,
        itemsPerPage,
      );
      setSearchResults(result.patients);
      setTotalResults(result.total);
    } catch {
      setSearchResults([]);
      setTotalResults(0);
    } finally {
      setIsSearching(false);
    }
  };

  const handleViewPatient = (patientId: string) => {
    router.push(`/patients/${patientId}`);
  };

  const handleRegisterPatient = () => {
    router.push("/patients/register");
  };

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              Patient Search
            </h1>
            <p className="text-muted-foreground">
              Search for patients in the system
            </p>
          </div>
          <div className="flex space-x-2">
            <Button variant="outline" onClick={() => router.push("/dashboard")}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to Dashboard
            </Button>
            {canRegisterPatient && (
              <Button onClick={handleRegisterPatient}>
                <Plus className="mr-2 h-4 w-4" />
                Register New Patient
              </Button>
            )}
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Search Patients</CardTitle>
            <CardDescription>
              Search by name, ID, or phone number. Results update after 3
              characters and a short pause.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col md:flex-row gap-4">
              <div className="w-full md:w-1/4">
                <Select
                  defaultValue={searchBy}
                  disabled={isSearching || isLoadingSuggestions}
                  onValueChange={(value) => {
                    setSearchBy(value);
                    setCurrentPage(1);
                    setSelectedPatientId(null);
                    setSearchResults([]);
                    setTotalResults(0);
                    setHasSearched(false);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Search by" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="name">Name</SelectItem>
                    <SelectItem value="id">Patient ID</SelectItem>
                    <SelectItem value="phone">Phone Number</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex w-full md:w-3/4 space-x-2">
                <div className="relative grow">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    type="search"
                    placeholder={`Search by ${searchBy}...`}
                    className="pl-8"
                    value={searchTerm}
                    disabled={isSearching || isLoadingSuggestions}
                    onChange={handleSearchInputChange}
                    onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                  />

                  {/* Search suggestions dropdown */}
                  {isLoadingSuggestions && (
                    <div
                      className="absolute z-10 mt-1 w-full rounded-md border bg-background px-4 py-3 text-sm text-muted-foreground"
                      role="status"
                    >
                      Searching patients...
                    </div>
                  )}
                  {!isLoadingSuggestions && searchSuggestions.length > 0 && (
                    <div className="absolute z-10 w-full mt-1 bg-white border rounded-md shadow-lg max-h-60 overflow-auto">
                      {searchSuggestions.map((patient) => (
                        <div
                          key={patient.id}
                          className="px-4 py-2 hover:bg-gray-100 cursor-pointer"
                          onClick={() => handleSuggestionSelect(patient)}
                        >
                          <div className="font-medium">{patient.name}</div>
                          <div className="text-sm text-muted-foreground">
                            ID: {patient.id} • {patient.gender}, {patient.age}{" "}
                            years
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <Button
                  onClick={handleSearch}
                  disabled={
                    isSearching ||
                    isLoadingSuggestions ||
                    !debouncedSearchTerm ||
                    debouncedSearchTerm !== searchTerm.trim()
                  }
                >
                  {isSearching || isLoadingSuggestions ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="mr-2 h-4 w-4" />
                  )}
                  {isSearching || isLoadingSuggestions
                    ? "Searching..."
                    : "Search"}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {hasSearched && (
          <Card>
            <CardHeader>
              <CardTitle>Search Results</CardTitle>
              <CardDescription>
                {isSearching
                  ? "Searching patients..."
                  : totalResults === 0
                    ? "No patients found matching your search criteria."
                    : `Found ${totalResults} patient(s) matching your search.`}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {isSearching ? (
                <PageLoading label="Searching patients..." />
              ) : searchResults.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Patient ID</TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead>Age/Gender</TableHead>
                      <TableHead>Contact</TableHead>
                      <TableHead>Last Visit</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {searchResults.map((patient) => (
                      <TableRow key={patient.id}>
                        <TableCell>{patient.id}</TableCell>
                        <TableCell className="font-medium">
                          <div className="space-y-1">
                            <div>{patient.name}</div>
                            <PatientCareStatusBadge
                              status={patient.careStatus}
                            />
                          </div>
                        </TableCell>
                        <TableCell>
                          {patient.age} / {patient.gender}
                        </TableCell>
                        <TableCell>
                          <div>{patient.phone}</div>
                          <div className="text-xs text-muted-foreground">
                            {patient.email}
                          </div>
                        </TableCell>
                        <TableCell>{patient.lastVisit}</TableCell>
                        <TableCell>
                          {patient.patientType === "hmo" ? (
                            <Badge
                              variant="outline"
                              className="bg-blue-50 text-blue-800"
                            >
                              HMO - {patient.hmoProvider}
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="bg-green-50 text-green-800"
                            >
                              Cash
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex space-x-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleViewPatient(patient.id)}
                            >
                              <User className="h-4 w-4 mr-1" />
                              View
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <div className="flex flex-col items-center justify-center py-12">
                  <FileText className="h-16 w-16 text-muted-foreground mb-4" />
                  <p className="text-muted-foreground text-center">
                    No patients found matching your search criteria.
                  </p>
                  <p className="text-sm text-muted-foreground text-center mt-2">
                    Try a different search term or criteria.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        )}
        {patientError && hasSearched && searchResults.length === 0 && (
          <p className="text-sm text-destructive" role="alert">
            {patientError}
          </p>
        )}
        {totalResults > itemsPerPage && (
          <div className="flex justify-center mt-6">
            <div className="flex space-x-1">
              <Button
                variant="outline"
                size="sm"
                onClick={() => handlePageChange(currentPage - 1)}
                disabled={
                  isSearching || isLoadingSuggestions || currentPage === 1
                }
              >
                Previous
              </Button>

              <span className="px-3 py-2 text-sm text-muted-foreground">
                Page {currentPage} of {totalPages}
              </span>

              <Button
                variant="outline"
                size="sm"
                onClick={() => handlePageChange(currentPage + 1)}
                disabled={
                  isSearching ||
                  isLoadingSuggestions ||
                  currentPage === totalPages
                }
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </div>
      <Toaster />
    </MainLayout>
  );
}
